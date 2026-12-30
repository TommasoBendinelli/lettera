package main

import "net/url"

type authorization struct {
	Expires int    `json:"expires_in"`
	Access  string `json:"access_token"`
	Refresh string `json:"refresh_token"`
	Error   string `json:"error"`
}

func refreshOAuth(c *credential) error {
	return googleExchange(c, url.Values{"grant_type": {"refresh_token"}, "refresh_token": {c.Refresh}})
}
