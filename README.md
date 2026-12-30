# Lettera

A Gmail-style mail app for the Mac and Android. Each device connects directly to your mail provider; there is no server in
between. This is a personal project, shared as it is.

It handles two accounts: Gmail, and one mailbox on your own domain (set up here for Aruba's servers).

## What it does

- One inbox for both accounts, with search, stars, archive, trash and Undo. Hold a message to select several.
- Formatted mail is rebuilt from an allowlist: no scripts, forms or frames. It fits the screen and follows dark mode.
- Pictures from other servers load only when you tap **Show images**.
- The phone keeps 30 days of inbox mail for reading offline.
- `lettera://gmail/<ID>` opens one Gmail message, where the ID is the hexadecimal number at the end of a Gmail web link.

## Setup

1. Put your two addresses in `ui/mail.js`, `direct/accounts.go` and `Direct.kt`, and your provider's servers in
   `direct/accounts.go`.
2. Build and open the app, then choose the profile circle → **Manage accounts** and sign in on each device.

For Gmail, use an [app password](https://myaccount.google.com/apppasswords) or your own Google OAuth client. The Mac reads a
Desktop client from `~/.config/tide-mail/google-desktop.json`. Android needs its package name and signing certificate registered
in Google Cloud. Passwords and grants are kept in the Mac Keychain or encrypted with Android Keystore.

## Build

- Mac: `macos/build.sh`, or `macos/build.sh install` to copy it to `~/Applications`. It needs Go, Xcode's command line tools,
  `rsvg-convert` and Python with Pillow. Set `LETTERA_SIGN_IDENTITY` to sign with your own identity.
- Android: `direct/build.sh android`, then `./gradlew assembleRelease` in `android`.

## Tests

- `go test ./...` in `direct`. `TIDE_PROBE=1` also checks the providers' TLS connections, without signing in.
- `node tests/open_link.cjs`, `node tests/rich_mail.cjs` and `node tests/mail_display.cjs`. The last two need `CHROMIUM` set to a
  Chrome or Chromium executable.

## Not included

The app was first called Tide Mail, and its package and data folder keep that name. The interface still has code for work
mailboxes read through Outlook, but the readers themselves are not part of this repository, so it is unused.
