package main

import (
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"net/url"
	"testing"
)

func TestGoogleBrowserLogin(t *testing.T) {
	a := googleBegin(`{"installed":{"client_id":"test.apps.googleusercontent.com","client_secret":"test"}}`)
	if a.Error != "" {
		t.Fatal(a.Error)
	}
	link, _ := url.Parse(a.Data.(obj)["url"].(string))
	query := link.Query()
	callback := query.Get("redirect_uri")
	redirect, err := url.Parse(callback)
	if err != nil || link.Host != "accounts.google.com" || redirect.Hostname() != "127.0.0.1" || redirect.Path != "/oauth2" || query.Get("scope") != "https://mail.google.com/" || query.Get("code_challenge_method") != "S256" {
		t.Fatal("Incorrect authorization configuration")
	}
	browser.Lock()
	challenge := sha256.Sum256([]byte(browser.active.verifier))
	browser.Unlock()
	if query.Get("code_challenge") != base64.RawURLEncoding.EncodeToString(challenge[:]) || query.Get("state") == "" {
		t.Fatal("Bad proof key")
	}
	if _, v := pollBrowser("wrong"); v.Error == "" {
		t.Fatal("Provider mismatch accepted")
	}
	for _, test := range []struct {
		state  string
		status int
	}{{"wrong", 400}, {query.Get("state"), 200}} {
		r, e := http.Get(callback + "?error=access_denied&state=" + url.QueryEscape(test.state))
		if e != nil {
			t.Fatal(e)
		}
		r.Body.Close()
		if r.StatusCode != test.status {
			t.Fatal("Unexpected callback status", r.StatusCode)
		}
	}
	if c, v := pollBrowser("gmail"); c != nil || v.Error == "" || v.Vault != "" {
		t.Fatal("Denied flow saved a credential")
	}
}
