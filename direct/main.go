package main

/*
#include <stdlib.h>
*/
import "C"
import (
	"bytes"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/emersion/go-sasl"
	"io"
	"log"
	"net"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/emersion/go-imap"
	"github.com/emersion/go-imap/client"
	"github.com/emersion/go-message/charset"
)

type obj = map[string]any
type provider struct{ Email, IMAP, SMTP string }
type ref struct {
	Account, Folder string
	UID, Validity   uint32
	MessageID       string
}
type request struct {
	LoadImages                                                     bool
	Op, Account, View, Q, To, Cc, Subject, Body, Email, Part, Link string
	Limit                                                          int
	Ref, Reply                                                     ref
	Refs                                                           []ref
	Value                                                          bool
	Attachment                                                     *struct {
		Name, Type string
		Data       []byte
	}
}
type credential struct {
	User, Password, Refresh, Access, ClientID, GoogleSecret string
	Platform                                                bool
	Expires                                                 int64
}
type envelope struct {
	Data  any    `json:"data,omitempty"`
	Error string `json:"error,omitempty"`
	Vault string `json:"vault,omitempty"`
}

func init()               { imap.CharsetReader = charset.Reader }
func main()               {}
func encode(v any) string { b, _ := json.Marshal(v); return string(b) }

//export TideOfflineLayout
func TideOfflineLayout(raw *C.char) (out *C.char) {
	defer func() {
		if recover() != nil {
			out = nil
		}
	}()
	s := offlineLayout(C.GoString(raw))
	if s == "" {
		return nil
	}
	return C.CString(s)
}

//export TideRequest
func TideRequest(payload, vault, password *C.char) (out *C.char) {
	defer func() {
		if recover() != nil {
			out = C.CString(encode(envelope{Error: "The mail provider returned an unexpected response."}))
		}
	}()
	return C.CString(encode(handle(C.GoString(payload), C.GoString(vault), C.GoString(password))))
}
func handle(payload, vault, password string) envelope {
	var p request
	if json.Unmarshal([]byte(payload), &p) != nil {
		return envelope{Error: "Invalid request."}
	}
	cfg, ok := providers[p.Account]
	if !ok || p.Ref.Account != "" && p.Ref.Account != p.Account || p.Reply.Account != "" && p.Reply.Account != p.Account {
		return envelope{Error: "Choose a direct account."}
	}
	for _, m := range p.Refs {
		if m.Account != p.Account {
			return envelope{Error: "Choose a direct account."}
		}
	}
	var c credential
	if vault != "" && json.Unmarshal([]byte(vault), &c) != nil {
		return envelope{Error: "Please reconnect this account."}
	}
	if p.Op == "status" {
		return envelope{Data: obj{"connected": vault != "", "email": cfg.Email}}
	}
	if p.Op == "probe" {
		if err := probe(cfg); err != nil {
			return envelope{Error: err.Error()}
		}
		return envelope{Data: true}
	}
	if p.Op == "google" && p.Account == "gmail" {
		return googleBegin(password)
	}
	if p.Op == "googlePoll" && p.Account == "gmail" {
		auth, result := pollBrowser("gmail")
		if auth == nil {
			return result
		}
		c = *auth
	} else if p.Op == "androidGoogle" && p.Account == "gmail" {
		if password == "" {
			return envelope{Error: "Please sign in with Google."}
		}
		c = credential{User: cfg.Email, Access: password, Platform: true}
	} else if p.Op == "connect" {
		if p.Account == "gmail" {
			var err error
			password, err = googleAppPassword(password)
			if err != nil {
				return envelope{Error: err.Error()}
			}
		}
		if password == "" || strings.ContainsAny(password, "\r\n\x00") {
			return envelope{Error: "Enter the mail password on this device."}
		}
		c = credential{User: cfg.Email, Password: password}
	} else if vault == "" {
		return envelope{Error: "Sign in on this device."}
	}
	if c.Platform {
		c.Access = password
	}
	result := envelope{}
	if c.Refresh != "" && c.Expires <= time.Now().Unix()+120 {
		if err := refreshOAuth(&c); err != nil {
			return envelope{Error: err.Error()}
		}
		result.Vault = encode(c)
	}
	if c.User == "" || (c.Password == "" && c.Access == "") {
		return envelope{Error: "Reconnect this account."}
	}
	if p.Op == "send" {
		data, err := send(p, cfg, c)
		if err != nil {
			result.Error = err.Error()
		} else {
			result.Data = data
		}
		return result
	}
	conn, err := openIMAP(cfg, c)
	if err != nil {
		result.Error = err.Error()
		return result
	}
	defer conn.Terminate()
	switch p.Op {
	case "connect", "googlePoll", "androidGoogle":
		if _, err = conn.Select("INBOX", true); err == nil {
			if c.Platform {
				c.Access = ""
			}
			result.Vault = encode(c)
			result.Data = obj{"connected": true}
		}
	case "list":
		result.Data, err = list(conn, p)
	case "find":
		result.Data, err = find(conn, p)
	case "draft":
		var raw []byte
		if raw, _, err = compose(p, cfg); err == nil {
			var box string
			if box, err = folder(conn, "drafts"); err == nil {
				err = conn.Append(box, []string{imap.DraftFlag}, time.Now(), bytes.NewReader(raw))
			}
		}
		result.Data = true
	default:
		result.Data, err = message(conn, p)
	}
	if err != nil {
		result.Error = err.Error()
		result.Data = nil
	}
	return result
}

type oauthAuth struct{ user, token string }

func (a oauthAuth) Start() (string, []byte, error) {
	return "XOAUTH2", []byte("user=" + a.user + "\x01auth=Bearer " + a.token + "\x01\x01"), nil
}
func (a oauthAuth) Next(b []byte) ([]byte, error) { return []byte{}, nil }
func tlsConfig(host string) *tls.Config {
	return &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}
}
func dial(host string, port string) (net.Conn, error) {
	d := &net.Dialer{Timeout: 8 * time.Second}
	c, err := tls.DialWithDialer(d, "tcp", net.JoinHostPort(host, port), tlsConfig(host))
	if err != nil {
		return nil, fmt.Errorf("Could not establish a secure connection to %s.", host)
	}
	c.SetDeadline(time.Now().Add(40 * time.Second))
	return c, nil
}
func probe(cfg provider) error {
	c, err := dial(cfg.IMAP, "993")
	if err != nil {
		return err
	}
	c.Close()
	s, err := smtpOpen(cfg)
	if err == nil {
		s.Close()
	}
	return err
}

// Google displays app passwords in groups, sometimes separated by non-breaking spaces.
func googleAppPassword(raw string) (string, error) {
	cleaned := strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, raw)
	for _, r := range cleaned {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') {
			return "", errors.New("Use only the 16 characters Google shows. Spaces are ignored.")
		}
	}
	if len(cleaned) != 16 {
		return "", fmt.Errorf("Entered %d of 16 characters. Use the app password from Google. Spaces are ignored.", len(cleaned))
	}
	return cleaned, nil
}

// Do not surface raw server text, which can include data from the sign-in request.
func signInError(cfg provider, oauth bool, err error) error {
	msg := strings.ToLower(err.Error())
	var netErr net.Error
	switch {
	case errors.As(err, &netErr), errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF), strings.Contains(msg, "connection closed"), strings.Contains(msg, "timeout"), strings.Contains(msg, "timed out"):
		return errors.New("The connection to " + cfg.IMAP + " was interrupted. Check your network and try again.")
	case strings.Contains(msg, "too many"), strings.Contains(msg, "rate limit"), strings.Contains(msg, "temporarily"):
		return errors.New("The mail service is temporarily limiting connections. Wait before trying again.")
	}
	if cfg.IMAP != "imap.gmail.com" {
		return errors.New("Sign-in declined by " + cfg.IMAP + ". Check your mailbox password.")
	}
	if oauth {
		return errors.New("Google could not authorize Gmail. Sign in again or use a Google app password.")
	}
	switch {
	case strings.Contains(msg, "web login"), strings.Contains(msg, "browser"), strings.Contains(msg, "suspicious"), strings.Contains(msg, "verify your"):
		return errors.New("Google requires a security check. Sign in to Gmail in your browser and review the security prompt.")
	case strings.Contains(msg, "invalid credentials"), strings.Contains(msg, "username and password"), strings.Contains(msg, "password required"), strings.Contains(msg, "authentication failed"), strings.Contains(msg, "badcredentials"):
		return errors.New("Google rejected the app password for " + cfg.Email + ". Check the Google account and all four groups of characters.")
	default:
		return errors.New("Gmail sign-in could not finish. Check your Google account for a security alert and try again.")
	}
}

func loginIMAP(conn *client.Client, cfg provider, c credential) error {
	if c.Access != "" {
		return conn.Authenticate(oauthAuth{c.User, c.Access})
	}
	if cfg.IMAP == "imap.gmail.com" {
		// openIMAP uses verified implicit TLS before any authentication.
		return conn.Authenticate(sasl.NewPlainClient("", c.User, c.Password))
	}
	return conn.Login(c.User, c.Password)
}
func openIMAP(cfg provider, c credential) (*client.Client, error) {
	socket, err := dial(cfg.IMAP, "993")
	if err != nil {
		return nil, err
	}
	conn, err := client.New(socket)
	if err != nil {
		socket.Close()
		return nil, errors.New("The IMAP server did not answer.")
	}
	conn.Timeout = 22 * time.Second
	conn.ErrorLog = log.New(io.Discard, "", 0)
	if err = loginIMAP(conn, cfg, c); err != nil {
		conn.Terminate()
		return nil, signInError(cfg, c.Access != "", err)
	}
	return conn, nil
}
func folder(c *client.Client, view string) (string, error) {
	names := map[string][]string{"sent": {"sent", "sent mail", "sent items", "posta inviata"}, "trash": {"trash", "deleted items", "bin", "cestino"}, "archives": {"archive", "archives", "all mail", "archivio", "tutti i messaggi"}, "drafts": {"drafts", "bozze"}, "spam": {"spam", "junk", "junk email", "junk e-mail", "posta indesiderata"}}
	if _, ok := names[view]; !ok {
		return "INBOX", nil
	}
	ch := make(chan *imap.MailboxInfo, 32)
	done := make(chan error, 1)
	go func() { done <- c.List("", "*", ch) }()
	var best string
	weight := 0
	for b := range ch {
		for _, attr := range b.Attributes {
			key := strings.ToLower(strings.TrimPrefix(attr, "\\"))
			if key == view || view == "archives" && key == "archive" || view == "spam" && key == "junk" {
				best = b.Name
				weight = 3
			}
			if view == "archives" && key == "all" && weight < 2 {
				best = b.Name
				weight = 2
			}
		}
		if weight < 1 {
			parts := strings.Split(strings.ToLower(b.Name), b.Delimiter)
			for _, name := range names[view] {
				if parts[len(parts)-1] == name {
					best = b.Name
					weight = 1
				}
			}
		}
	}
	if <-done != nil || best == "" {
		return "", errors.New("This mailbox doesn’t expose a " + view + " folder.")
	}
	return best, nil
}
func has(flags []string, flag string) bool {
	for _, f := range flags {
		if strings.EqualFold(f, flag) {
			return true
		}
	}
	return false
}
func addresses(items []*imap.Address) []string {
	a := []string{}
	for _, v := range items {
		if v == nil || v.HostName == "" {
			continue
		}
		s := v.Address()
		if v.PersonalName != "" {
			s = v.PersonalName + " <" + s + ">"
		}
		a = append(a, s)
	}
	return a
}
func list(c *client.Client, p request) (obj, error) {
	f, err := folder(c, p.View)
	if err != nil {
		return nil, err
	}
	status, err := c.Status("INBOX", []imap.StatusItem{imap.StatusUnseen})
	var unread uint32
	if err == nil {
		unread = status.Unseen
	}
	box, err := c.Select(f, true)
	if err != nil {
		return nil, errors.New("Could not open this folder.")
	}
	rows := []obj{}
	result := obj{"unread": unread, "rows": rows}
	if box.Messages == 0 {
		return result, nil
	}
	query := imap.NewSearchCriteria()
	query.WithoutFlags = []string{imap.DeletedFlag}
	if p.View == "starred" {
		query.WithFlags = []string{imap.FlaggedFlag}
	}
	if p.View == "unread" {
		query.WithoutFlags = append(query.WithoutFlags, imap.SeenFlag)
	}
	if strings.TrimSpace(p.Q) != "" {
		query.Text = []string{strings.TrimSpace(p.Q)}
	}
	ids, err := c.UidSearch(query)
	if err != nil {
		return nil, errors.New("Mailbox search failed. Try refreshing.")
	}
	if len(ids) == 0 {
		return result, nil
	}
	limit := min(5000, max(80, p.Limit))
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	if len(ids) > limit {
		ids = ids[len(ids)-limit:]
		result["more"] = true
	}
	set := new(imap.SeqSet)
	set.AddNum(ids...)
	if rows, err = fetchRows(c, set, p.Account, f, box.UidValidity); err != nil {
		return nil, err
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i]["date"].(int64) > rows[j]["date"].(int64) })
	result["rows"] = rows
	return result, nil
}

// fetchRows downloads what the message list shows of these messages in the selected folder.
func fetchRows(c *client.Client, set *imap.SeqSet, account, f string, validity uint32) ([]obj, error) {
	rows := []obj{}
	ch := make(chan *imap.Message, 20)
	done := make(chan error, 1)
	go func() {
		done <- c.UidFetch(set, []imap.FetchItem{imap.FetchUid, imap.FetchFlags, imap.FetchEnvelope, imap.FetchInternalDate}, ch)
	}()
	for m := range ch {
		e := m.Envelope
		if e == nil {
			continue
		}
		stamp := e.Date
		if stamp.IsZero() {
			stamp = m.InternalDate
		}
		rows = append(rows, obj{"account": account, "id": m.Uid, "uid": m.Uid, "validity": validity, "folder": f, "messageID": e.MessageId, "from": strings.Join(addresses(e.From), ", "), "to": addresses(e.To), "date": stamp.UnixMilli(), "subject": e.Subject, "read": has(m.Flags, imap.SeenFlag), "star": has(m.Flags, imap.FlaggedFlag)})
	}
	if <-done != nil {
		return nil, errors.New("Could not download mail headers.")
	}
	return rows, nil
}
func gmailLabels(data obj, msg *imap.Message) {
	labels, ok := msg.Items["X-GM-LABELS"].([]interface{})
	if !ok {
		return
	}
	data["inInbox"] = false
	for _, field := range labels {
		label, err := imap.ParseString(field)
		if err != nil {
			continue
		}
		switch strings.ToLower(label) {
		case "\\important":
			data["important"] = true
		case "\\inbox":
			data["inInbox"] = true
		}
	}
}

func message(c *client.Client, p request) (any, error) {
	// A selection shares one folder, so the server changes all of it in one command.
	refs := p.Refs
	if len(refs) == 0 {
		refs = []ref{p.Ref}
	}
	m := refs[0]
	set := new(imap.SeqSet)
	for _, r := range refs {
		if r.UID == 0 || r.Folder != m.Folder || r.Validity != m.Validity {
			return nil, errors.New("Refresh the message list.")
		}
		set.AddNum(r.UID)
	}
	if m.UID == 0 || m.Validity == 0 || m.Folder == "" {
		return nil, errors.New("Refresh the message list.")
	}
	readOnly := p.Op == "body" || p.Op == "file"
	box, err := c.Select(m.Folder, readOnly)
	if err != nil || box.UidValidity != m.Validity {
		return nil, errors.New("The folder changed. Refresh your inbox.")
	}
	if readOnly {
		if len(refs) > 1 {
			return nil, errors.New("Open one message at a time.")
		}
		section := &imap.BodySectionName{Peek: true, Partial: []int{0, 24 << 20}}
		fields := []imap.FetchItem{imap.FetchUid, imap.FetchRFC822Size, section.FetchItem()}
		if p.Account == "gmail" && p.Op == "body" {
			if supported, _ := c.Support("X-GM-EXT-1"); supported {
				fields = append(fields, "X-GM-LABELS")
			}
		}
		ch := make(chan *imap.Message, 1)
		done := make(chan error, 1)
		go func() {
			done <- c.UidFetch(set, fields, ch)
		}()
		var found *imap.Message
		for v := range ch {
			if v.Uid == m.UID {
				found = v
			}
		}
		if <-done != nil || found == nil {
			return nil, errors.New("Message missing. Refresh the inbox.")
		}
		if found.Size > 24<<20 {
			return nil, errors.New("This message exceeds the 24 MB download limit.")
		}
		b := found.GetBody(section)
		if b == nil {
			return nil, errors.New("The provider returned no message content.")
		}
		part := -1
		if p.Op == "file" {
			part, err = strconv.Atoi(p.Part)
			if err != nil || part < 0 {
				return nil, errors.New("Invalid attachment.")
			}
		}
		data, err := parseDisplayMail(b, part, p.LoadImages)
		if err == nil && p.Op == "body" && p.Account == "gmail" {
			gmailLabels(data, found)
		}
		return data, err
	}
	switch p.Op {
	case "read", "star":
		op := imap.RemoveFlags
		if p.Value {
			op = imap.AddFlags
		}
		flag := imap.SeenFlag
		if p.Op == "star" {
			flag = imap.FlaggedFlag
		}
		err = c.UidStore(set, imap.FormatFlagsOp(imap.FlagsOp(op), true), []interface{}{flag}, nil)
	case "archive", "restore", "trash", "spam":
		target := map[string]string{"archive": "archives", "trash": "trash", "restore": "inbox", "spam": "spam"}[p.Op]
		dst, e := folder(c, target)
		if e != nil {
			return nil, e
		}
		if dst == m.Folder {
			return nil, errors.New("Message already in that folder.")
		}
		if ok, _ := c.Support("MOVE"); !ok {
			return nil, errors.New("The provider does not support safe message moves.")
		}
		err = c.UidMove(set, dst)
	default:
		return nil, errors.New("Unsupported mail operation.")
	}
	if err != nil {
		return nil, errors.New("The server did not accept this change.")
	}
	return true, nil
}
