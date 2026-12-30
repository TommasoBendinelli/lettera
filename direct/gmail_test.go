package main

import (
	"errors"
	"net"
	"testing"
	"time"

	"github.com/emersion/go-imap"
	"github.com/emersion/go-imap/backend"
	"github.com/emersion/go-imap/backend/memory"
	"github.com/emersion/go-imap/client"
	"github.com/emersion/go-imap/server"
)

// Local only. Accept exactly the synthetic login expected on the wire.
type testGoogleMailbox struct{ *memory.Backend }

func (m testGoogleMailbox) Login(info *imap.ConnInfo, user, pass string) (backend.User, error) {
	if user != "test.user@example.test" || pass != "abcdxyzwhijklmno" {
		return nil, errors.New("invalid credentials")
	}
	return m.Backend.Login(info, "username", "password")
}

func TestGoogleAppPasswordWire(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := server.New(testGoogleMailbox{memory.New()})
	srv.AllowInsecureAuth = true
	go srv.Serve(ln)
	defer srv.Close()
	for _, sample := range []struct {
		input    string
		accepted bool
	}{
		{"abcd xyzw hijk lmno", true},
		{"abcd\u00a0xyzw\u200bhijk\u202flmno", true},
		{"abcd xyzw hijk lmn0", false},
	} {
		conn, err := client.Dial(ln.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		conn.Timeout = 3 * time.Second
		pass, err := googleAppPassword(sample.input)
		if err != nil {
			t.Fatal(err)
		}
		authErr := loginIMAP(conn, providers["gmail"], credential{User: "test.user@example.test", Password: pass})
		if (authErr == nil) != sample.accepted {
			t.Fatal("unexpected IMAP authentication result")
		}
		if sample.accepted {
			if _, err = conn.Select("INBOX", true); err != nil {
				t.Fatal(err)
			}
		}
		conn.Terminate()
	}
}
