package main

import (
	"bytes"
	"errors"
	"io"
	"net"
	"net/mail"
	"net/smtp"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	mime "github.com/emersion/go-message/mail"
	"golang.org/x/net/html"
)

func plainHTML(raw string) string {
	root, err := html.Parse(strings.NewReader(raw))
	if err != nil {
		return ""
	}
	var out strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode {
			switch n.Data {
			case "head", "style", "script", "noscript", "iframe", "svg", "object":
				return
			case "p", "div", "tr", "li", "br", "h1", "h2", "h3":
				out.WriteString("\n")
			}
		}
		if n.Type == html.TextNode {
			out.WriteString(n.Data)
		}
		for v := n.FirstChild; v != nil; v = v.NextSibling {
			walk(v)
		}
		if n.Type == html.ElementNode && n.Data == "a" {
			for _, a := range n.Attr {
				if a.Key == "href" && (strings.HasPrefix(a.Val, "https://") || strings.HasPrefix(a.Val, "http://")) {
					out.WriteString(" " + a.Val + " ")
				}
			}
		}
	}
	walk(root)
	lines := []string{}
	for _, l := range strings.Split(out.String(), "\n") {
		if s := strings.Join(strings.Fields(l), " "); s != "" {
			lines = append(lines, s)
		}
	}
	return strings.Join(lines, "\n")
}
func parseMail(body io.Reader, want int) (obj, error) {
	return parseDisplayMail(body, want, false)
}
func parseDisplayMail(body io.Reader, want int, load bool) (obj, error) {
	var photos []photo
	remaining := pictureBudget
	r, err := mime.CreateReader(body)
	if err != nil && r == nil {
		return nil, errors.New("Could not decode the message.")
	}
	defer r.Close()
	var text, htmlText string
	files := []obj{}
	for i := 0; i < 512; i++ {
		part, e := r.NextPart()
		if e == io.EOF {
			break
		}
		if part == nil {
			return nil, errors.New("This message contains an invalid part.")
		}
		if want < 0 && remaining > 0 && len(photos) < 32 {
			ct := strings.ToLower(part.Header.Get("Content-Type"))
			if strings.HasPrefix(ct, "image/") {
				b, err := io.ReadAll(io.LimitReader(part.Body, int64(min(remaining, maxPicture)+1)))
				if err == nil && len(b) <= min(remaining, maxPicture) {
					name := ""
					if h, ok := part.Header.(*mime.AttachmentHeader); ok {
						name, _ = h.Filename()
					}
					photos = append(photos, photo{imageCID(part.Header.Get("Content-ID")), name, b})
					remaining -= len(b)
				}
			}
		}
		switch h := part.Header.(type) {
		case *mime.InlineHeader:
			ct, _, _ := h.ContentType()
			if want >= 0 || ct != "text/plain" && ct != "text/html" {
				continue
			}
			b, _ := io.ReadAll(io.LimitReader(part.Body, 2<<20))
			if ct == "text/plain" && text == "" {
				text = string(b)
			} else if ct == "text/html" && htmlText == "" {
				htmlText = string(b)
			}
		case *mime.AttachmentHeader:
			name, _ := h.Filename()
			name = filepath.Base(strings.ReplaceAll(name, "\\", "/"))
			if name == "" || name == "." || name == ".." || strings.ContainsAny(name, "\r\n\x00/") {
				name = "Attachment-" + strconv.Itoa(i)
			}
			if i == want {
				data, e := io.ReadAll(io.LimitReader(part.Body, (12<<20)+1))
				if e != nil || len(data) > 12<<20 {
					return nil, errors.New("Attachment unavailable or larger than 12 MB.")
				}
				return obj{"name": name, "data": data}, nil
			}
			files = append(files, obj{"name": name, "partName": strconv.Itoa(i)})
		}
	}
	if want >= 0 {
		return nil, errors.New("Attachment no longer available.")
	}
	if strings.TrimSpace(text) == "" {
		text = plainHTML(htmlText)
	}
	reply := ""
	if a, _ := r.Header.AddressList("Reply-To"); len(a) > 0 {
		reply = a[0].Address
	}
	var cc []string
	if a, _ := r.Header.AddressList("Cc"); a != nil {
		for _, v := range a {
			cc = append(cc, v.Address)
		}
	}
	parts, blocked, layout := displayMail(htmlText, photos, load)
	return obj{"text": text, "files": files, "replyTo": reply, "cc": cc, "parts": parts, "blockedImages": blocked, "layout": layout}, nil
}
func compose(p request, cfg provider) ([]byte, []string, error) {
	var h mime.Header
	var raw bytes.Buffer
	var recipients []string
	if p.Email != cfg.Email || strings.ContainsAny(p.To+p.Cc+p.Subject+p.Reply.MessageID, "\r\n\x00") {
		return nil, nil, errors.New("Check the sender, recipients and subject.")
	}
	h.SetAddressList("From", []*mail.Address{{Address: cfg.Email}})
	for _, pair := range [][2]string{{"To", p.To}, {"Cc", p.Cc}} {
		if strings.TrimSpace(pair[1]) == "" {
			continue
		}
		addrs, err := mail.ParseAddressList(pair[1])
		if err != nil {
			return nil, nil, errors.New("Check the recipient addresses.")
		}
		for _, v := range addrs {
			recipients = append(recipients, v.Address)
		}
		h.SetAddressList(pair[0], addrs)
	}
	if p.Op == "send" && len(recipients) == 0 {
		return nil, nil, errors.New("Enter at least one recipient.")
	}
	h.SetDate(time.Now())
	h.SetSubject(p.Subject)
	if err := h.GenerateMessageIDWithHostname(strings.Split(cfg.Email, "@")[1]); err != nil {
		return nil, nil, err
	}
	if id := strings.Trim(p.Reply.MessageID, " <>"); id != "" && !strings.ContainsAny(id, "<> ") {
		h.SetMsgIDList("In-Reply-To", []string{id})
		h.SetMsgIDList("References", []string{id})
	}
	w, e := mime.CreateWriter(&raw, h)
	if e != nil {
		return nil, nil, e
	}
	var inline mime.InlineHeader
	inline.SetContentType("text/plain", map[string]string{"charset": "utf-8"})
	b, e := w.CreateSingleInline(inline)
	if e != nil {
		return nil, nil, e
	}
	if _, e = b.Write([]byte(p.Body)); e != nil {
		return nil, nil, e
	}
	if e = b.Close(); e != nil {
		return nil, nil, e
	}
	if file := p.Attachment; file != nil {
		if len(file.Data) > 12<<20 || strings.ContainsAny(file.Name+file.Type, "\r\n\x00") {
			return nil, nil, errors.New("Check the attachment name and 12 MB size limit.")
		}
		var a mime.AttachmentHeader
		ct := file.Type
		if ct == "" {
			ct = "application/octet-stream"
		}
		a.SetContentType(ct, nil)
		a.SetFilename(filepath.Base(file.Name))
		part, e := w.CreateAttachment(a)
		if e != nil {
			return nil, nil, e
		}
		if _, e = part.Write(file.Data); e != nil {
			return nil, nil, e
		}
		if e = part.Close(); e != nil {
			return nil, nil, e
		}
	}
	if e = w.Close(); e != nil {
		return nil, nil, e
	}
	return raw.Bytes(), recipients, nil
}
func smtpOpen(cfg provider) (*smtp.Client, error) {
	var conn net.Conn
	var err error
	start := cfg.SMTP == "smtp.office365.com"
	if start {
		conn, err = net.DialTimeout("tcp", cfg.SMTP+":587", 8*time.Second)
	} else {
		conn, err = dial(cfg.SMTP, "465")
	}
	if err != nil {
		return nil, errors.New("Cannot reach the outgoing mail server.")
	}
	conn.SetDeadline(time.Now().Add(45 * time.Second))
	s, err := smtp.NewClient(conn, cfg.SMTP)
	if err != nil {
		conn.Close()
		return nil, errors.New("SMTP connection failed.")
	}
	if start {
		if err = s.StartTLS(tlsConfig(cfg.SMTP)); err != nil {
			s.Close()
			return nil, errors.New("Could not secure the SMTP connection.")
		}
	}
	return s, nil
}

type smtpOAuth struct{ oauthAuth }

func (a smtpOAuth) Start(info *smtp.ServerInfo) (string, []byte, error) {
	if !info.TLS {
		return "", nil, errors.New("TLS required.")
	}
	return a.oauthAuth.Start()
}
func (a smtpOAuth) Next(_ []byte, more bool) ([]byte, error) {
	if more {
		return []byte{}, nil
	}
	return nil, nil
}
func send(p request, cfg provider, c credential) (obj, error) {
	raw, recipients, e := compose(p, cfg)
	if e != nil {
		return nil, e
	}
	s, e := smtpOpen(cfg)
	if e != nil {
		return nil, e
	}
	defer s.Close()
	auth := smtp.PlainAuth("", c.User, c.Password, cfg.SMTP)
	if c.Access != "" {
		auth = smtpOAuth{oauthAuth{c.User, c.Access}}
	}
	if s.Auth(auth) != nil {
		return nil, errors.New("The outgoing server declined SMTP authentication.")
	}
	if s.Mail(cfg.Email) != nil {
		return nil, errors.New("The provider did not accept this sender.")
	}
	for _, addr := range recipients {
		if s.Rcpt(addr) != nil {
			return nil, errors.New("A recipient was declined. Nothing was sent.")
		}
	}
	w, e := s.Data()
	if e != nil {
		return nil, errors.New("The provider declined this message.")
	}
	if _, e = w.Write(raw); e != nil {
		return nil, errors.New("Connection interrupted while sending.")
	}
	if e = w.Close(); e != nil {
		return nil, errors.New("Delivery unconfirmed. Check Sent before retrying.")
	}
	s.Quit()
	result := obj{"sent": true}
	if p.Account == "aruba" {
		result["warning"] = "Sent, but the Sent copy could not be saved."
		if im, e := openIMAP(cfg, c); e == nil {
			defer im.Terminate()
			if f, e := folder(im, "sent"); e == nil && im.Append(f, []string{"\\Seen"}, time.Now(), bytes.NewReader(raw)) == nil {
				delete(result, "warning")
			}
		}
	}
	return result, nil
}
