package main

import (
	"net/url"
	"strconv"
	"strings"

	"golang.org/x/net/html"
)

// Keep JSON depth independent of nested newsletter tables. CSS is data for
// the reader's presentation filter, never markup for innerHTML.
type mailLayout struct {
	Nodes              []layoutNode `json:"nodes"`
	CSS                []string     `json:"css,omitempty"`
	external, embedded bool
}

type layoutNode struct {
	Parent  int               `json:"parent"`
	Tag     string            `json:"tag,omitempty"`
	Text    string            `json:"text,omitempty"`
	Attrs   map[string]string `json:"attrs,omitempty"`
	Picture int               `json:"picture,omitempty"` // 1-based position in parts
}

// Background IMAP sync only reads the HTML part. Store the same layout as
// the foreground reader without decoding any images or fetching resources.
func offlineLayout(raw string) string {
	doc, err := html.Parse(strings.NewReader(raw))
	if err != nil {
		return ""
	}
	layout := buildLayout(doc, nil)
	if layout == nil {
		return ""
	}
	data := encode(obj{"layout": layout, "blockedImages": layout.external, "needsPictures": layout.embedded})
	if len(data) > 400000 {
		return ""
	}
	return data
}

func tinyPicture(n *html.Node) bool {
	tiny := func(s string) bool {
		s = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(strings.ToLower(s)), "!important"))
		v, err := strconv.ParseFloat(strings.TrimSpace(strings.TrimSuffix(s, "px")), 64)
		return err == nil && v <= 1
	}
	if tiny(imgAttr(n, "width")) || tiny(imgAttr(n, "height")) {
		return true
	}
	for _, decl := range strings.Split(strings.ToLower(imgAttr(n, "style")), ";") {
		k, v, _ := strings.Cut(decl, ":")
		switch strings.TrimSpace(k) {
		case "opacity":
			if strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(v), "!important")) == "0" {
				return true
			}
		case "width", "height", "max-width", "max-height":
			if tiny(v) {
				return true
			}
		}
	}
	return false
}

func buildLayout(doc *html.Node, pictures map[*html.Node]int) *mailLayout {
	var out mailLayout
	var overflow bool
	var walk func(*html.Node, int, int)
	walk = func(n *html.Node, parent, depth int) {
		if depth > 100 || len(out.Nodes) >= 16000 {
			overflow = true
			return
		}
		switch n.Type {
		case html.TextNode:
			if parent >= 0 {
				out.Nodes = append(out.Nodes, layoutNode{Parent: parent, Text: n.Data})
			}
			return
		case html.ElementNode:
			if n.Namespace != "" {
				return
			}
			switch n.Data {
			case "style":
				if n.FirstChild != nil && len(out.CSS) < 64 {
					out.CSS = append(out.CSS, n.FirstChild.Data)
				}
				return
			case "script", "title", "noscript", "iframe", "template", "object", "embed", "canvas", "video", "audio", "textarea", "select", "button":
				return
			case "body", "div", "p", "span", "a", "img", "br", "hr", "wbr", "center", "font",
				"table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "col", "colgroup",
				"section", "header", "footer", "article", "main", "figure", "figcaption", "address",
				"h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code", "sub", "sup",
				"b", "strong", "em", "i", "u", "s", "strike", "del", "small", "ul", "ol", "li", "dl", "dt", "dd":
				if n.Data == "img" {
					if tinyPicture(n) {
						return
					}
					if pictures == nil {
						src := strings.ToLower(imgAttr(n, "src"))
						switch {
						case strings.HasPrefix(src, "https://"), strings.HasPrefix(src, "//"):
							out.external = true
						case strings.HasPrefix(src, "cid:"), strings.HasPrefix(src, "data:image/"):
							out.embedded = true
						}
					}
				}
				item := layoutNode{Parent: parent, Tag: n.Data}
				if index, ok := pictures[n]; ok {
					item.Picture = index + 1
				}
				attrs := map[string]string{}
				for _, a := range n.Attr {
					if a.Namespace != "" {
						continue
					}
					switch a.Key {
					case "hidden":
						return
					case "class", "id", "style", "dir", "lang", "align", "valign", "bgcolor", "color", "width", "height",
						"cellspacing", "cellpadding", "border", "colspan", "rowspan", "face", "size", "alt", "title":
						attrs[a.Key] = a.Val
					case "href":
						u, err := url.Parse(strings.TrimSpace(a.Val))
						if n.Data == "a" && err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != "" && u.User == nil {
							attrs["href"] = u.String()
						}
					}
				}
				item.Attrs = attrs
				parent = len(out.Nodes)
				out.Nodes = append(out.Nodes, item)
			}
		case html.DocumentNode:
		default:
			return
		}
		for c := n.FirstChild; c != nil && !overflow; c = c.NextSibling {
			walk(c, parent, depth+1)
		}
	}
	walk(doc, -1, 0)
	if overflow || len(out.Nodes) < 2 {
		return nil
	}
	return &out
}
