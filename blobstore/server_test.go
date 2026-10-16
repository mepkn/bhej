package main

import (
	"bytes"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var (
	testKey = bytes.Repeat([]byte{7}, 32)
	now     = time.UnixMilli(1_700_000_000_000)
	blobID  = "j97abc123def456ghi789"
)

func newServer(t *testing.T) (*Server, http.Handler) {
	s := &Server{Dir: t.TempDir(), Key: testKey, Now: func() time.Time { return now }}
	return s, s.Handler()
}

func ticket(op, id string, max int64) string {
	return signTicket(testKey, Ticket{Op: op, ID: id, Exp: now.UnixMilli() + 60_000, Max: max})
}

func do(h http.Handler, method, path, tkt string, body []byte) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, bytes.NewReader(body))
	if tkt != "" {
		req.Header.Set("Authorization", "Ticket "+tkt)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestPutGetDelete(t *testing.T) {
	_, h := newServer(t)
	body := []byte("ciphertext")
	if rec := do(h, "PUT", "/files/"+blobID, ticket("put", blobID, 100), body); rec.Code != http.StatusCreated {
		t.Fatalf("put: %d %s", rec.Code, rec.Body)
	}
	rec := do(h, "GET", "/files/"+blobID, ticket("get", blobID, 0), nil)
	if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), body) {
		t.Fatalf("get: %d %q", rec.Code, rec.Body)
	}
	if got := rec.Header().Get("Content-Type"); got != "application/octet-stream" {
		t.Errorf("Content-Type = %q", got)
	}
	if rec := do(h, "DELETE", "/files/"+blobID, ticket("del", blobID, 0), nil); rec.Code != http.StatusNoContent {
		t.Fatalf("delete: %d", rec.Code)
	}
	if rec := do(h, "GET", "/files/"+blobID, ticket("get", blobID, 0), nil); rec.Code != http.StatusNotFound {
		t.Fatalf("get after delete: %d", rec.Code)
	}
}

func TestBlobsAreWriteOnce(t *testing.T) {
	_, h := newServer(t)
	do(h, "PUT", "/files/"+blobID, ticket("put", blobID, 100), []byte("first"))
	if rec := do(h, "PUT", "/files/"+blobID, ticket("put", blobID, 100), []byte("second")); rec.Code != http.StatusConflict {
		t.Fatalf("overwrite: %d", rec.Code)
	}
	if rec := do(h, "GET", "/files/"+blobID, ticket("get", blobID, 0), nil); rec.Body.String() != "first" {
		t.Fatalf("blob changed: %q", rec.Body)
	}
}

func TestTicketsAreRefused(t *testing.T) {
	_, h := newServer(t)
	other := "k1111111111111111111"
	expired := signTicket(testKey, Ticket{Op: "get", ID: blobID, Exp: now.UnixMilli()})
	forged := signTicket(bytes.Repeat([]byte{8}, 32), Ticket{Op: "get", ID: blobID, Exp: now.UnixMilli() + 60_000})
	good := ticket("get", blobID, 0)
	tampered := strings.Replace(good, good[:5], "AAAAA", 1)

	cases := map[string]struct{ method, path, tkt string }{
		"none":        {"GET", "/files/" + blobID, ""},
		"expired":     {"GET", "/files/" + blobID, expired},
		"wrong key":   {"GET", "/files/" + blobID, forged},
		"tampered":    {"GET", "/files/" + blobID, tampered},
		"other blob":  {"GET", "/files/" + other, good},
		"wrong op":    {"DELETE", "/files/" + blobID, good},
		"put for get": {"PUT", "/files/" + blobID, good},
		"garbage":     {"GET", "/files/" + blobID, "not-a-ticket"},
	}
	for name, c := range cases {
		if rec := do(h, c.method, c.path, c.tkt, []byte("x")); rec.Code != http.StatusForbidden {
			t.Errorf("%s: got %d, want 403", name, rec.Code)
		}
	}
}

func TestBadIDsNeverReachTheFilesystem(t *testing.T) {
	s, h := newServer(t)
	secret := filepath.Join(filepath.Dir(s.Dir), "secret")
	os.WriteFile(secret, []byte("x"), 0o600)
	for _, id := range []string{"..%2Fsecret", "ABC123DEF456GHI789", "short", ".upload-123456789012345"} {
		// Even a validly signed ticket for the bad id is refused.
		rec := do(h, "GET", "/files/"+id, ticket("get", id, 0), nil)
		if rec.Code == http.StatusOK {
			t.Errorf("%s: served", id)
		}
	}
}

func TestSizeLimit(t *testing.T) {
	_, h := newServer(t)
	if rec := do(h, "PUT", "/files/"+blobID, ticket("put", blobID, 4), []byte("12345")); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("over limit: %d", rec.Code)
	}
	// Without Content-Length (streamed), the limit still holds.
	req := httptest.NewRequest("PUT", "/files/"+blobID, io.MultiReader(strings.NewReader("123"), strings.NewReader("45")))
	req.ContentLength = -1
	req.Header.Set("Authorization", "Ticket "+ticket("put", blobID, 4))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("streamed over limit: %d", rec.Code)
	}
	if rec := do(h, "PUT", "/files/"+blobID, ticket("put", blobID, 4), []byte("1234")); rec.Code != http.StatusCreated {
		t.Fatalf("exactly at limit: %d", rec.Code)
	}
}

func TestNoTempFilesLeftBehind(t *testing.T) {
	s, h := newServer(t)
	do(h, "PUT", "/files/"+blobID, ticket("put", blobID, 4), []byte("too large"))
	do(h, "PUT", "/files/"+blobID, ticket("put", blobID, 100), []byte("ok"))
	entries, _ := os.ReadDir(s.Dir)
	if len(entries) != 1 || entries[0].Name() != blobID {
		t.Fatalf("dir = %v", entries)
	}
}

func TestDownloadLink(t *testing.T) {
	_, h := newServer(t)
	do(h, "PUT", "/files/"+blobID, ticket("put", blobID, 100), []byte("png"))
	tkt := signTicket(testKey, Ticket{Op: "get", ID: blobID, Exp: now.UnixMilli() + 60_000, Name: "my photo ü.png", Type: "image/png"})

	rec := do(h, "GET", "/files/"+blobID+"?t="+tkt, "", nil)
	if rec.Code != http.StatusOK || rec.Body.String() != "png" {
		t.Fatalf("link: %d %q", rec.Code, rec.Body)
	}
	if got := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, "attachment;") || !strings.Contains(got, "filename*=utf-8''my%20photo%20%C3%BC.png") {
		t.Errorf("Content-Disposition = %q", got)
	}
	if got := rec.Header().Get("Content-Type"); got != "application/octet-stream" {
		t.Errorf("Content-Type = %q", got)
	}

	rec = do(h, "GET", "/files/"+blobID+"?inline&t="+tkt, "", nil)
	if got := rec.Header().Get("Content-Type"); got != "image/png" {
		t.Errorf("inline Content-Type = %q", got)
	}
	if got := rec.Header().Get("Content-Security-Policy"); !strings.Contains(got, "sandbox") {
		t.Errorf("CSP = %q", got)
	}

	// Scriptable types never go inline.
	svg := signTicket(testKey, Ticket{Op: "get", ID: blobID, Exp: now.UnixMilli() + 60_000, Name: "x.svg", Type: "image/svg+xml"})
	rec = do(h, "GET", "/files/"+blobID+"?inline&t="+svg, "", nil)
	if got := rec.Header().Get("Content-Type"); got != "application/octet-stream" {
		t.Errorf("svg Content-Type = %q", got)
	}

	// The query ticket only works for downloads.
	if rec := do(h, "DELETE", "/files/"+blobID+"?t="+signTicket(testKey, Ticket{Op: "del", ID: blobID, Exp: now.UnixMilli() + 60_000}), "", nil); rec.Code != http.StatusForbidden {
		t.Errorf("delete via query: %d", rec.Code)
	}
}

// The same ticket is checked in backend/convex/lib/tickets.test.ts, so the two
// implementations can't drift apart.
func TestTicketFromConvex(t *testing.T) {
	key := bytes.Repeat([]byte{1}, 32)
	const fromConvex = "eyJvcCI6ImdldCIsImlkIjoiajk3YWJjMTIzZGVmNDU2Z2hpNzg5IiwiZXhwIjoxNzAwMDAwMDYwMDAwLCJtYXgiOjB9.dYJQvm00Z5TXmkrSQDNYNsEzRDMnjQ4kmMWQ2847fpM"
	got, err := verifyTicket(key, fromConvex, now)
	if err != nil {
		t.Fatal(err)
	}
	if got != (Ticket{Op: "get", ID: blobID, Exp: 1_700_000_060_000}) {
		t.Fatalf("got %+v", got)
	}
}
