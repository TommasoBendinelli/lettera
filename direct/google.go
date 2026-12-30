package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

type browserFlow struct {
	state, verifier, callback, id, secret, provider, user string
	listener                                              net.Listener
	codes                                                 chan string
	deadline                                              time.Time
}

var browser struct {
	sync.Mutex
	active *browserFlow
}

func googleBegin(config string) envelope {
	var file struct {
		Installed struct {
			ID     string `json:"client_id"`
			Secret string `json:"client_secret"`
		} `json:"installed"`
	}
	if json.Unmarshal([]byte(config), &file) != nil || !strings.HasSuffix(file.Installed.ID, ".apps.googleusercontent.com") || file.Installed.Secret == "" {
		return envelope{Error: "Choose the Desktop app OAuth JSON downloaded for Lettera from Google Cloud."}
	}
	return beginBrowser("gmail", file.Installed.ID, file.Installed.Secret, providers["gmail"].Email)
}
func beginBrowser(provider, id, secret, user string) envelope {
	l, e := net.Listen("tcp4", "127.0.0.1:0")
	if e != nil {
		return envelope{Error: "Cannot start the local sign-in callback."}
	}
	host := l.Addr().String()
	endpoint, requested := "https://accounts.google.com/o/oauth2/v2/auth?", "https://mail.google.com/"
	f := &browserFlow{provider: provider, user: user, state: rand.Text(), verifier: rand.Text() + rand.Text(), callback: "http://" + host + "/oauth2", id: id, secret: secret, listener: l, codes: make(chan string, 1), deadline: time.Now().Add(5 * time.Minute)}
	browser.Lock()
	if browser.active != nil {
		browser.active.listener.Close()
	}
	browser.active = f
	browser.Unlock()
	srv := http.Server{ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 10 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.Host != host || r.URL.Path != "/oauth2" || r.URL.Query().Get("state") != f.state {
			http.Error(w, "Invalid request", 400)
			return
		}
		select {
		case f.codes <- r.URL.Query().Get("code"):
		default:
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		io.WriteString(w, "Return to Lettera to finish signing in.")
	})}
	go srv.Serve(l)
	time.AfterFunc(5*time.Minute, func() {
		srv.Close()
		browser.Lock()
		if browser.active == f {
			browser.active = nil
		}
		browser.Unlock()
	})
	hash := sha256.Sum256([]byte(f.verifier))
	query := url.Values{"client_id": {f.id}, "redirect_uri": {f.callback}, "code_challenge": {base64.RawURLEncoding.EncodeToString(hash[:])}, "code_challenge_method": {"S256"}, "state": {f.state}, "login_hint": {user}, "response_type": {"code"}, "scope": {requested}}
	query.Set("access_type", "offline")
	query.Set("prompt", "consent")
	return envelope{Data: obj{"url": endpoint + query.Encode()}}
}
func googleExchange(c *credential, v url.Values) error {
	v.Set("client_id", c.ClientID)
	v.Set("client_secret", c.GoogleSecret)
	client := http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.PostForm("https://oauth2.googleapis.com/token", v)
	if err != nil {
		return errors.New("Could not reach Google.")
	}
	defer res.Body.Close()
	var a authorization
	if json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(&a) != nil || a.Access == "" {
		return errors.New("Google did not authorize Lettera. Please sign in again.")
	}
	if a.Refresh != "" {
		c.Refresh = a.Refresh
	}
	if c.Refresh == "" {
		return errors.New("Please authorize offline access for Gmail.")
	}
	c.Access = a.Access
	c.Expires = time.Now().Unix() + int64(a.Expires)
	return nil
}
func pollBrowser(provider string) (*credential, envelope) {
	browser.Lock()
	f := browser.active
	if f == nil || f.provider != provider || time.Now().After(f.deadline) {
		browser.Unlock()
		return nil, envelope{Error: "Sign-in expired. Start again."}
	}
	select {
	case code := <-f.codes:
		browser.active = nil
		browser.Unlock()
		f.listener.Close()
		if code == "" {
			return nil, envelope{Error: "Sign-in was cancelled or denied. Check that the app has approval."}
		}
		c := credential{User: providers["gmail"].Email, ClientID: f.id, GoogleSecret: f.secret}
		if err := googleExchange(&c, url.Values{"grant_type": {"authorization_code"}, "redirect_uri": {f.callback}, "code": {code}, "code_verifier": {f.verifier}}); err != nil {
			return nil, envelope{Error: err.Error()}
		}
		return &c, envelope{}
	default:
		browser.Unlock()
		return nil, envelope{Data: obj{"pending": true}}
	}
}
