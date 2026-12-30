package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"

	"golang.org/x/net/html"
)

const maxPicture = 3 << 20
const pictureBudget = 5 << 20

// Sender-controlled URLs must never reach local services or the private relay.
// Resolve once and dial only the validated address, including on redirects.
func publicPictureIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Zone() != "" {
		return false
	}
	if ip.Is6() && !netip.MustParsePrefix("2000::/3").Contains(ip) {
		return false
	}
	for _, cidr := range []string{"0.0.0.0/8", "100.64.0.0/10", "192.0.0.0/24", "198.18.0.0/15", "240.0.0.0/4", "2002::/16", "2001::/32"} {
		if netip.MustParsePrefix(cidr).Contains(ip) {
			return false
		}
	}
	return true
}
func pictureURL(u *url.URL) bool {
	return u != nil && u.Scheme == "https" && u.User == nil && u.Hostname() != "" && (u.Port() == "" || u.Port() == "443") && len(u.String()) <= 4096
}
func pictureDial(ctx context.Context, network, addr string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil || port != "443" {
		return nil, errors.New("invalid image address")
	}
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, err
	}
	d := net.Dialer{Timeout: 3 * time.Second}
	for _, ip := range ips {
		if !publicPictureIP(ip) {
			continue
		}
		if conn, e := d.DialContext(ctx, network, net.JoinHostPort(ip.String(), port)); e == nil {
			return conn, nil
		}
	}
	return nil, errors.New("image unreachable")
}

var pictureClient = &http.Client{
	Transport: &http.Transport{DialContext: pictureDial, DisableCompression: true, MaxResponseHeaderBytes: 64 << 10, IdleConnTimeout: 15 * time.Second},
	Timeout:   5 * time.Second,
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		req.Header.Del("Referer")
		if len(via) > 3 || !pictureURL(req.URL) {
			return http.ErrUseLastResponse
		}
		return nil
	},
}

func getPicture(ctx context.Context, src string, limit int) []byte {
	req, err := http.NewRequestWithContext(ctx, "GET", src, nil)
	if err != nil || !pictureURL(req.URL) {
		return nil
	}
	req.Header.Set("Accept", "image/png,image/jpeg,image/gif")
	resp, err := pictureClient.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 || resp.ContentLength > int64(limit) {
		return nil
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, int64(limit+1)))
	if err != nil || len(data) > limit {
		return nil
	}
	return data
}

func pictureData(data []byte) string {
	if len(data) == 0 || len(data) > maxPicture {
		return ""
	}
	c, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || c.Width < 2 || c.Height < 2 || int64(c.Width)*int64(c.Height) > 24000000 {
		return ""
	}
	return "data:image/" + format + ";base64," + base64.StdEncoding.EncodeToString(data)
}

type photo struct {
	cid, name string
	data      []byte
}

func imgAttr(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if a.Key == key {
			return strings.TrimSpace(a.Val)
		}
	}
	return ""
}
func imageCID(s string) string {
	return strings.Trim(strings.TrimSpace(s), "<>")
}

// Both readers share the same validated pictures. Neither receives a remote img src.
func displayMail(raw string, photos []photo, load bool) (parts []obj, blocked bool, layout *mailLayout) {
	left := pictureBudget
	used := map[int]bool{}
	pictures := map[*html.Node]int{}
	images, requests := 0, 0
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	add := func(data []byte, alt string, width int) bool {
		if len(data) > left || images >= 32 {
			return false
		}
		src := pictureData(data)
		if src == "" {
			return false
		}
		left -= len(data)
		images++
		parts = append(parts, obj{"image": src, "alt": alt, "width": width})
		return true
	}
	// Only carry these presentation attributes across the native bridge.
	type format struct {
		link, size                      string
		bold, italic, underline, strike bool
	}
	breaks, space := 0, false
	var walk func(*html.Node, format)
	walk = func(n *html.Node, style format) {
		if len(parts) > 12000 {
			return
		}
		if n.Type == html.TextNode {
			fields := strings.Fields(n.Data)
			if len(fields) == 0 {
				space = space || n.Data != ""
				return
			}
			part := obj{"text": strings.Join(fields, " "), "href": style.link, "line": breaks > 0,
				"space": space || !strings.HasPrefix(n.Data, fields[0])}
			if breaks > 1 {
				part["gap"] = true
			}
			if style.bold {
				part["bold"] = true
			}
			if style.italic {
				part["italic"] = true
			}
			if style.underline {
				part["underline"] = true
			}
			if style.strike {
				part["strike"] = true
			}
			if style.size != "" {
				part["size"] = style.size
			}
			parts = append(parts, part)
			breaks = 0
			space = !strings.HasSuffix(n.Data, fields[len(fields)-1])
			return
		}
		block := 0
		if n.Type == html.ElementNode {
			for _, a := range n.Attr {
				if a.Key == "hidden" {
					return
				}
			}
			css := strings.ToLower(strings.Join(strings.Fields(imgAttr(n, "style")), ""))
			if strings.Contains(css, "display:none") || strings.Contains(css, "visibility:hidden") {
				return
			}
			for _, rule := range strings.Split(css, ";") {
				key, value, _ := strings.Cut(rule, ":")
				switch key {
				case "font-size", "font":
					switch {
					case strings.HasPrefix(value, "x-small"), value == "11px", value == "8pt":
						style.size = "xs"
					case strings.HasPrefix(value, "small"), value == "12px", value == "10pt":
						style.size = "sm"
					case strings.HasPrefix(value, "large"), value == "18px":
						style.size = "lg"
					default:
						style.size = ""
					}
				case "font-weight":
					style.bold = value == "bold" || value == "700" || value == "800" || value == "900"
				case "font-style":
					style.italic = value == "italic"
				case "text-decoration":
					style.underline = strings.Contains(value, "underline")
					style.strike = strings.Contains(value, "line-through")
				}
			}
			switch n.Data {
			case "head", "script", "style", "noscript", "iframe", "svg", "object", "template", "canvas", "video", "audio":
				return
			case "br":
				breaks = min(2, breaks+1)
				return
			case "div", "tr", "li", "table", "section", "header", "footer":
				block = 1
			case "p", "blockquote", "pre":
				block = 2
			case "td", "th":
				space = true
				style.bold = style.bold || n.Data == "th"
			case "h1", "h2", "h3", "h4", "h5", "h6":
				block, style.bold, style.size = 2, true, "lg"
			case "b", "strong":
				style.bold = true
			case "i", "em":
				style.italic = true
			case "u":
				style.underline = true
			case "s", "del", "strike":
				style.strike = true
			case "small":
				style.size = "sm"
			case "a":
				href := imgAttr(n, "href")
				if u, e := url.Parse(href); e == nil && u.Host != "" && u.User == nil && (u.Scheme == "https" || u.Scheme == "http") {
					style.link = href
				}
			case "img":
				width, _ := strconv.Atoi(imgAttr(n, "width"))
				if tinyPicture(n) || images >= 32 {
					return
				}
				alt, src := imgAttr(n, "alt"), imgAttr(n, "src")
				lower := strings.ToLower(src)
				var data []byte
				switch {
				case strings.HasPrefix(lower, "cid:"):
					cid, _ := url.PathUnescape(src[4:])
					for i, p := range photos {
						if cid != "" && imageCID(cid) == p.cid {
							used[i] = true
							data = p.data
							break
						}
					}
				case strings.HasPrefix(lower, "data:image/"):
					if h, b, ok := strings.Cut(src, ","); ok && strings.HasSuffix(h, ";base64") {
						data, _ = base64.StdEncoding.DecodeString(b)
					}
				case strings.HasPrefix(lower, "https://") || strings.HasPrefix(lower, "//"):
					if strings.HasPrefix(src, "//") {
						src = "https:" + src
					}
					if load && requests < 20 && left > 0 && ctx.Err() == nil {
						requests++
						data = getPicture(ctx, src, min(left, maxPicture))
					}
					if len(data) == 0 {
						blocked = true
					}
				default:
					return
				}
				if add(data, alt, width) {
					pictures[n] = len(parts) - 1
				} else {
					if strings.HasPrefix(src, "https://") {
						blocked = true
					}
					if alt != "" {
						parts = append(parts, obj{"alt": alt})
					}
				}
				breaks = 1
				return
			}
		}
		breaks = max(breaks, block)
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			walk(child, style)
		}
		breaks = max(breaks, block)
	}
	if raw != "" {
		if doc, e := html.Parse(strings.NewReader(raw)); e == nil {
			walk(doc, format{})
			if len(parts) <= 12000 {
				layout = buildLayout(doc, pictures)
			}
		}
	}
	if len(parts) > 12000 {
		parts = nil
	}
	for i, p := range photos {
		if used[i] {
			continue
		}
		if add(p.data, p.name, 0) {
			parts[len(parts)-1]["attachment"] = true
		}
	}
	return
}
