package main

import (
	"net"
	"strings"
	"testing"
	"time"

	"github.com/emersion/go-imap"
	"github.com/emersion/go-imap/backend"
	"github.com/emersion/go-imap/backend/memory"
	"github.com/emersion/go-imap/client"
	"github.com/emersion/go-imap/server"
)

// The memory backend has no MOVE, so add it as copy, flag and expunge.
type moveBackend struct{ *memory.Backend }
type moveUser struct{ backend.User }
type moveBox struct{ backend.Mailbox }

type text struct{ *strings.Reader }

func literal(s string) imap.Literal { return text{strings.NewReader(s)} }

func (b moveBackend) Login(info *imap.ConnInfo, user, pass string) (backend.User, error) {
	u, err := b.Backend.Login(info, user, pass)
	return moveUser{u}, err
}
func (u moveUser) GetMailbox(name string) (backend.Mailbox, error) {
	m, err := u.User.GetMailbox(name)
	if err != nil {
		return nil, err
	}
	return moveBox{m}, nil
}
func (m moveBox) MoveMessages(uid bool, set *imap.SeqSet, dest string) error {
	if err := m.CopyMessages(uid, set, dest); err != nil {
		return err
	}
	if err := m.UpdateMessagesFlags(uid, set, imap.AddFlags, []string{imap.DeletedFlag}); err != nil {
		return err
	}
	return m.Expunge()
}

func TestSelection(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	s := server.New(moveBackend{memory.New()})
	s.AllowInsecureAuth = true
	go s.Serve(ln)
	defer s.Close()
	c, err := client.Dial(ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Terminate()
	if err = c.Login("username", "password"); err != nil {
		t.Fatal(err)
	}
	for _, box := range []string{"Trash", "Archive", "Junk"} {
		if err = c.Create(box); err != nil {
			t.Fatal(err)
		}
	}
	for range 3 {
		if err = c.Append("INBOX", nil, time.Now(), literal("Subject: More\r\n\r\nHello")); err != nil {
			t.Fatal(err)
		}
	}
	rows := func(view string) []obj {
		t.Helper()
		data, err := list(c, request{Account: "gmail", View: view})
		if err != nil {
			t.Fatal(view, err)
		}
		return data["rows"].([]obj)
	}
	refs := func(items []obj) (a []ref) {
		for _, r := range items {
			a = append(a, ref{Account: "gmail", Folder: r["folder"].(string), UID: r["uid"].(uint32), Validity: r["validity"].(uint32)})
		}
		return
	}
	change := func(op string, value bool, items []ref) error {
		_, err := message(c, request{Account: "gmail", Op: op, Value: value, Refs: items})
		return err
	}
	inbox := refs(rows("inbox"))
	if len(inbox) != 4 {
		t.Fatal("unexpected inbox", inbox)
	}
	if err = change("star", true, inbox[:2]); err != nil || len(rows("starred")) != 2 {
		t.Fatal("star", err)
	}
	if err = change("read", false, inbox); err != nil || len(rows("unread")) != 4 {
		t.Fatal("unread", err)
	}
	mixed := []ref{inbox[0], inbox[1]}
	mixed[1].Folder = "Trash"
	if change("trash", true, mixed) == nil {
		t.Fatal("accepted two folders in one change")
	}
	if change("body", true, inbox) == nil {
		t.Fatal("opened several messages at once")
	}
	if len(rows("inbox")) != 4 {
		t.Fatal("a rejected change moved mail")
	}
	if err = change("trash", true, inbox[:2]); err != nil || len(rows("trash")) != 2 || len(rows("inbox")) != 2 {
		t.Fatal("trash", err)
	}
	if err = change("archive", true, inbox[2:3]); err != nil || len(rows("archives")) != 1 {
		t.Fatal("archive", err)
	}
	if err = change("spam", true, inbox[3:]); err != nil || len(rows("spam")) != 1 || len(rows("inbox")) != 0 {
		t.Fatal("spam", err)
	}
	if err = change("restore", true, refs(rows("trash"))); err != nil || len(rows("inbox")) != 2 {
		t.Fatal("restore", err)
	}
	if handle(`{"op":"trash","account":"gmail","refs":[{"account":"aruba"}]}`, "", "").Error != "Choose a direct account." {
		t.Fatal("accepted another account")
	}
}
