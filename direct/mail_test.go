package main

import (
	"bytes"
	"errors"
	"github.com/emersion/go-imap/backend/memory"
	"github.com/emersion/go-imap/client"
	"github.com/emersion/go-imap/server"
	"net"
	"os"
	"strings"
	"testing"
)

func TestDirectNoRelay(t *testing.T) {
	for _, payload := range []string{`{"op":"status","account":"outlook"}`, `{"op":"list","account":"gmail","ref":{"account":"other"}}`, `{"op":"status","account":"unknown"}`, `{"op":"connect","account":"eth"}`, `{"op":"status","account":"eth"}`, `{"op":"begin","account":"eth"}`} {
		if handle(payload, "", "").Error == "" {
			t.Fatal("unexpected route")
		}
	}
	for id := range providers {
		payload := encode(obj{"op": "list", "account": id})
		if handle(payload, "", "").Error == "" {
			t.Fatal("read without sign-in")
		}
	}
}
func TestMIME(t *testing.T) {
	cfg := providers["gmail"]
	p := request{Op: "send", Account: "gmail", Email: cfg.Email, Subject: "Résumé ✉️", Body: "Something simple.\nTwo lines.", To: "user@example.org", Cc: "team@example.org"}
	p.Attachment = &struct {
		Name, Type string
		Data       []byte
	}{"résumé.pdf", "application/pdf", []byte("Hello, world!")}
	data, to, err := compose(p, cfg)
	if err != nil || len(to) != 2 {
		t.Fatal(err, to)
	}
	decoded, err := parseMail(bytes.NewReader(data), -1)
	if err != nil || !strings.Contains(decoded["text"].(string), "Two lines.") || len(decoded["files"].([]obj)) != 1 {
		t.Fatal(err, decoded)
	}
	file, err := parseMail(bytes.NewReader(data), 1)
	if err != nil || file["name"] != "résumé.pdf" || !bytes.Equal(file["data"].([]byte), p.Attachment.Data) {
		t.Fatal(err, file)
	}
	p.Subject = "oops\r\nBcc: extra@example.org"
	if _, _, e := compose(p, cfg); e == nil {
		t.Fatal("accepted header injection")
	}
}
func TestAccountMail(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s := server.New(memory.New())
	s.AllowInsecureAuth = true
	go s.Serve(ln)
	defer s.Close()
	c, err := client.Dial(ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Terminate()
	if err = loginIMAP(c, providers["gmail"], credential{User: "username", Password: "password"}); err != nil {
		t.Fatal(err)
	}
	p := request{Account: "gmail", View: "inbox"}
	data, err := list(c, p)
	if err != nil {
		t.Fatal(err)
	}
	rows := data["rows"].([]obj)
	if len(rows) != 1 {
		t.Fatal("unexpected inbox", data)
	}
	r := rows[0]
	p.Ref = ref{Account: "gmail", Folder: "INBOX", UID: r["uid"].(uint32), Validity: r["validity"].(uint32)}
	p.Op = "body"
	d, err := message(c, p)
	if err != nil || !strings.Contains(d.(obj)["text"].(string), "Hi there") {
		t.Fatal(err, d)
	}
	p.Op = "star"
	p.Value = true
	if _, e := message(c, p); e != nil {
		t.Fatal(e)
	}
	p.View = "starred"
	data, err = list(c, p)
	if err != nil || len(data["rows"].([]obj)) != 1 {
		t.Fatal(err, data)
	}
	p.Ref.Validity++
	if _, e := message(c, p); e == nil {
		t.Fatal("accepted stale UID")
	}
}
func TestTLS(t *testing.T) {
	if os.Getenv("TIDE_PROBE") != "1" {
		t.Skip("optional mail provider check")
	}
	for id, cfg := range providers {
		t.Run(id, func(t *testing.T) {
			if err := probe(cfg); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestGoogleAppPassword(t *testing.T) {
	for _, raw := range []string{"abcdefghijklmnop", "abcd efgh ijkl mnop", "abcd\u00a0efgh\u202fijkl\u200bmnop", "\ufeffabcd\tefgh\nijkl\u200emnop\r"} {
		got, err := googleAppPassword(raw)
		if err != nil || got != "abcdefghijklmnop" {
			t.Fatal("failed to normalize app password")
		}
	}
	for _, bad := range []string{"", "abc", "abcdefghijklmno!", "abcdefghijklmnopq", "abcd efgh ijkl mnop extra"} {
		if got, err := googleAppPassword(bad); got != "" || err == nil {
			t.Fatal("bad input accepted")
		}
	}
	for issue, expected := range map[string]string{"Invalid credentials (Failure)": "rejected", "Web login required": "security check", "Too many simultaneous connections": "limiting", "connection closed": "interrupted", "unknown": "could not finish"} {
		got := signInError(providers["gmail"], false, errors.New(issue+" hidden")).Error()
		if !strings.Contains(got, expected) || strings.Contains(got, "hidden") {
			t.Fatal("unsafe or inaccurate error")
		}
	}
}
