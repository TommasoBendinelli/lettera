package main

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/netip"
	"strings"
	"testing"
)

func samplePNG() []byte {
	var b bytes.Buffer
	png.Encode(&b, image.NewRGBA(image.Rect(0, 0, 16, 12)))
	return b.Bytes()
}
func TestPictures(t *testing.T) {
	raw := strings.ReplaceAll(`Content-Type: multipart/related; boundary=photo

--photo
Content-Type: multipart/alternative; boundary=text

--text
Content-Type: text/plain

fallback
--text
Content-Type: text/html

<p>Hello <b>reader</b></p><img src="cid:test%40example"><script>untrusted()</script><p>After</p><a href="javascript:alert(1)">Link</a>
--text--
--photo
Content-Type: image/png
Content-Disposition: inline
Content-ID: <test@example>
Content-Transfer-Encoding: base64

`+base64.StdEncoding.EncodeToString(samplePNG())+`
--photo--
`, "\n", "\r\n")
	d, e := parseMail(strings.NewReader(raw), -1)
	if e != nil {
		t.Fatal(e)
	}
	parts := d["parts"].([]obj)
	if len(parts) != 5 || parts[2]["image"] == nil || parts[3]["text"] != "After" || parts[1]["space"] != true || parts[4]["href"] != "" || d["text"] != "fallback" {
		t.Fatal(parts)
	}
	photoOnly := strings.Replace(raw, "cid:test%40example", "bad", 1)
	photoOnly = strings.Replace(photoOnly, "inline", "attachment; filename=photo.png", 1)
	d, e = parseMail(strings.NewReader(photoOnly), -1)
	if e != nil || len(d["files"].([]obj)) != 1 {
		t.Fatal(e)
	}
	parts = d["parts"].([]obj)
	if len(parts) != 5 || parts[0]["text"] != "Hello" || parts[1]["bold"] != true || parts[4]["attachment"] != true || parts[4]["image"] == nil {
		t.Fatal("Expected the formatted body followed by the photo attachment")
	}
}

func TestNoImageFormatting(t *testing.T) {
	raw := "<MailBody><html><body style=\"font:x-small arial,sans-serif\">Hello<br/><br/><b>Title: </b>Yoga<br/><strong>Place: </strong>" +
		"<a href=\"https://example.org/class\">Sports Center</a><script>bad()</script><span style=\"display: none\">hidden</span></body></html></MailBody>"
	parts, blocked, _ := displayMail(raw, nil, false)
	if blocked || len(parts) != 5 || parts[0]["size"] != "xs" || parts[1]["gap"] != true || parts[1]["bold"] != true ||
		parts[2]["space"] != true || parts[2]["bold"] != nil || parts[3]["line"] != true || parts[3]["gap"] != nil ||
		parts[4]["href"] != "https://example.org/class" || parts[4]["text"] != "Sports Center" {
		t.Fatal(parts)
	}
}

type transport func(*http.Request) (*http.Response, error)

func (t transport) RoundTrip(r *http.Request) (*http.Response, error) { return t(r) }
func TestExternalPictures(t *testing.T) {
	for _, s := range []string{"127.0.0.1", "192.168.0.1", "100.90.1.1", "::1", "::ffff:169.254.169.254", "fe80::1", "fc00::2"} {
		if publicPictureIP(netip.MustParseAddr(s)) {
			t.Fatal(s)
		}
	}
	calls := 0
	saved := pictureClient
	defer func() { pictureClient = saved }()
	pictureClient = &http.Client{Transport: transport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.Host != "example.org" || len(r.Header.Values("Cookie")) > 0 {
			t.Fatal("unexpected request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(bytes.NewReader(samplePNG()))}, nil
	})}
	raw := `<img src="https://example.org/photo" width="200"><img src="https://example.org/pixel" height="1"><img src="data:image/svg+xml;base64,PHN2Zz4=">`
	raw += `<img src="https://tracker.invalid/one" style="height:1.0px !important"><img src="https://tracker.invalid/two" width="01"><div hidden><img src="https://tracker.invalid/three"></div>`
	if parts, blocked, _ := displayMail(raw, nil, false); calls != 0 || !blocked || len(parts) != 0 {
		t.Fatal("unexpected fetch")
	}
	if parts, blocked, _ := displayMail(raw, nil, true); calls != 1 || blocked || len(parts) != 1 || parts[0]["image"] == nil {
		t.Fatal(parts)
	}
}
