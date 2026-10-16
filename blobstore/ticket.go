package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// A ticket is issued by Convex (backend/convex/lib/tickets.ts) after it has checked
// the session. It allows one operation on one blob for a few
// minutes:
//
//	base64url(JSON payload) "." base64url(HMAC-SHA256(key, payload part))
type Ticket struct {
	Op   string `json:"op"`             // "put", "get" or "del"
	ID   string `json:"id"`             // blob id
	Exp  int64  `json:"exp"`            // expiry, UTC ms
	Max  int64  `json:"max"`            // put only: max body bytes
	Name string `json:"name,omitempty"` // get only: download file name
	Type string `json:"type,omitempty"` // get only: MIME type, for inline previews
}

var errBadTicket = errors.New("bad ticket")

var b64 = base64.RawURLEncoding

func verifyTicket(key []byte, raw string, now time.Time) (Ticket, error) {
	payload, sig, ok := strings.Cut(raw, ".")
	if !ok {
		return Ticket{}, errBadTicket
	}
	got, err := b64.DecodeString(sig)
	if err != nil {
		return Ticket{}, errBadTicket
	}
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(payload))
	if !hmac.Equal(got, mac.Sum(nil)) {
		return Ticket{}, errBadTicket
	}
	body, err := b64.DecodeString(payload)
	if err != nil {
		return Ticket{}, errBadTicket
	}
	var t Ticket
	if err := json.Unmarshal(body, &t); err != nil {
		return Ticket{}, errBadTicket
	}
	if now.UnixMilli() >= t.Exp {
		return Ticket{}, errBadTicket
	}
	return t, nil
}

// signTicket is only used by tests; Convex issues the real ones.
func signTicket(key []byte, t Ticket) string {
	body, _ := json.Marshal(t)
	payload := b64.EncodeToString(body)
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(payload))
	return payload + "." + b64.EncodeToString(mac.Sum(nil))
}
