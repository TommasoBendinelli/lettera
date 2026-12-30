package main

import (
	"errors"
	"regexp"
	"strconv"

	"github.com/emersion/go-imap"
	"github.com/emersion/go-imap/client"
	"github.com/emersion/go-imap/commands"
	"github.com/emersion/go-imap/responses"
)

var gmailID = regexp.MustCompile(`^[0-9a-f]{15,16}$`)

// gmailSearch looks for one of Gmail's own numbers, which the library's search criteria cannot express.
type gmailSearch struct {
	field string
	id    uint64
}

func (s gmailSearch) Command() *imap.Command {
	return &imap.Command{Name: "SEARCH", Arguments: []interface{}{
		imap.RawString(s.field), imap.RawString(strconv.FormatUint(s.id, 10))}}
}

// find gives the list row of the email a Gmail web link names (…#all/1a25f0ffd827b450) and the view it is in.
// The inbox comes first, so an email that is there can be archived as from the inbox.
func find(c *client.Client, p request) (obj, error) {
	id, err := strconv.ParseUint(p.Link, 16, 64)
	if p.Account != "gmail" || err != nil || !gmailID.MatchString(p.Link) {
		return nil, errors.New("This link does not name a Gmail message.")
	}
	for _, view := range []string{"inbox", "archives", "spam", "trash"} {
		f, err := folder(c, view)
		if err != nil {
			continue
		}
		box, err := c.Select(f, true)
		if err != nil {
			return nil, errors.New("Could not open this folder.")
		}
		// A link can name a message or a conversation. Of a conversation, the newest message.
		for _, field := range []string{"X-GM-MSGID", "X-GM-THRID"} {
			found := new(responses.Search)
			status, err := c.Execute(&commands.Uid{Cmd: gmailSearch{field, id}}, found)
			if err != nil || status.Err() != nil {
				return nil, errors.New("Mailbox search failed. Try again.")
			}
			var uid uint32
			for _, n := range found.Ids {
				uid = max(uid, n)
			}
			if uid == 0 {
				continue
			}
			set := new(imap.SeqSet)
			set.AddNum(uid)
			rows, err := fetchRows(c, set, p.Account, f, box.UidValidity)
			if err != nil {
				return nil, err
			}
			if len(rows) == 1 {
				return obj{"row": rows[0], "view": view}, nil
			}
		}
	}
	return nil, errors.New("This email is no longer in Gmail.")
}
