package main

import (
	"testing"

	"github.com/emersion/go-imap"
)

func TestGmailLabels(t *testing.T) {
	m := new(imap.Message)
	if err := m.Parse([]interface{}{"X-GM-LABELS", []interface{}{"\\Inbox", "\\Important", "Custom"}}); err != nil {
		t.Fatal(err)
	}
	body := obj{}
	gmailLabels(body, m)
	if body["important"] != true || body["inInbox"] != true {
		t.Fatal(body)
	}
	body = obj{}
	gmailLabels(body, new(imap.Message))
	if len(body) != 0 {
		t.Fatal(body)
	}
}
