package main

import (
	"encoding/base64"
	"os"
	"strings"
	"testing"
)

func TestOfflineLayout(t *testing.T) {
	raw := `<style>.head{color:#fff}</style><h2 class="head">Title</h2><img src="https://example.org/offer"><img src="cid:hero"><img src="data:image/jpeg;base64,AAA"><script>steal()</script>`
	s := offlineLayout(raw)
	for _, field := range []string{`"blockedImages":true`, `"needsPictures":true`, `color:#fff`, `"tag":"h2"`} {
		if !strings.Contains(s, field) {
			t.Fatal("missing", field)
		}
	}
	for _, field := range []string{"example.org", "base64", "cid:", "steal"} {
		if strings.Contains(s, field) {
			t.Fatal("unexpected", field)
		}
	}
	if offlineLayout(`<p>`+strings.Repeat("x", 400000)+`</p>`) != "" {
		t.Fatal("oversized layout")
	}
}

func TestNewsletter(t *testing.T) {
	raw := `Content-Type: text/html; charset=utf-8

<html><head><style>
@import "https://tracker.invalid/css";
@media only screen and (max-width: 600px) { .headline {font-size:30px!important} }
body {color:#fff;background-color:#121212}
.headline {font-size:42px}
:host {display:none!important}
.who {display:none}
</style></head>
<body onload="alert(1)"><script>steal()</script>
<div style="display:none">Preview only</div>
<table width="640" cellpadding="0" cellspacing="0" style="width:640px;min-width:640px"><tr>
<td style="padding:18px;background-image:url(https://tracker.invalid/bg)">
<h1 class="headline">A year of music</h1>
<p style="font-size:20px;line-height:1.4">Your favorite songs are waiting. Pick up where you left off.</p>
<a href="https://example.org/play" onclick="steal()" data-act="trash" style="display:block;text-align:center;padding:16px 0;background:#ffd500;color:black;border-radius:32px;text-decoration:none">Start playing</a>
<p><img src="https://example.org/banner" alt="Concert offers"></p>
<img src="https://tracker.invalid/pixel" style="height:1px!important">
<img alt="Cover" src="data:image/png;base64,` + base64.StdEncoding.EncodeToString(samplePNG()) + `">
<a href="javascript:steal()">More</a><iframe src="https://tracker.invalid/frame"></iframe>
</td></tr></table></body></html>`
	d, err := parseMail(strings.NewReader(strings.ReplaceAll(raw, "\n", "\r\n")), -1)
	if err != nil {
		t.Fatal(err)
	}
	layout := d["layout"].(*mailLayout)
	if layout == nil || len(layout.CSS) != 1 || d["blockedImages"] != true {
		t.Fatal("expected HTML layout, CSS and remote picture notice")
	}
	for _, s := range []string{"onclick", "onload", "data-act", "steal()", "tracker.invalid/pixel", "iframe", "base64,"} {
		if strings.Contains(encode(layout), s) {
			t.Fatalf("unsafe or duplicated content: %s", s)
		}
	}
	var link, picture bool
	for i, n := range layout.Nodes {
		if n.Parent >= i {
			t.Fatal("bad parent")
		}
		if n.Tag == "a" && n.Attrs["href"] == "https://example.org/play" {
			link = strings.Contains(n.Attrs["style"], "#ffd500")
		}
		if n.Tag == "img" && n.Picture > 0 {
			picture = d["parts"].([]obj)[n.Picture-1]["image"] != nil
		}
	}
	if !link || !picture {
		t.Fatal("lost button or embedded picture")
	}
	// Optional fixture used by the browser integration test.
	if file := os.Getenv("TIDE_TEST_NEWSLETTER"); file != "" {
		if err := os.WriteFile(file, []byte(encode(d)), 0600); err != nil {
			t.Fatal(err)
		}
	}
}
