package main

import (
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// Server stores dropped files on disk, named by id. Whether a request is
// allowed is decided by Convex and carried in the ticket.
type Server struct {
	Dir string
	Key []byte
	Now func() time.Time
}

// Convex document ids: lowercase letters and digits. Anything else (a slash,
// "..") is refused before it gets near the filesystem.
var validID = regexp.MustCompile(`^[a-z0-9]{16,64}$`)

// Types served inline when asked; SVG is left out as it can carry script.
var inlineType = regexp.MustCompile(`^(image/(png|jpeg|gif|webp|avif|heic)|video/(mp4|webm|quicktime))$`)

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /files/healthz", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("PUT /files/{id}", s.put)
	mux.HandleFunc("GET /files/{id}", s.get)
	mux.HandleFunc("DELETE /files/{id}", s.del)
	return s.headers(mux)
}

func (s *Server) headers(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-store")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
		h.Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

// ticket checks the Authorization header ("Ticket <token>"), or the t query
// parameter for downloads, so a plain link can hand the file to the browser's
// own downloader. A failure gives no detail about why.
func (s *Server) ticket(w http.ResponseWriter, r *http.Request, op string) (Ticket, string, bool) {
	id := r.PathValue("id")
	raw, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Ticket ")
	if !ok && op == "get" {
		raw = r.URL.Query().Get("t")
		ok = raw != ""
	}
	if !ok || !validID.MatchString(id) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return Ticket{}, "", false
	}
	t, err := verifyTicket(s.Key, raw, s.Now())
	if err != nil || t.Op != op || t.ID != id {
		http.Error(w, "forbidden", http.StatusForbidden)
		return Ticket{}, "", false
	}
	return t, filepath.Join(s.Dir, id), true
}

// Blobs are write-once: a put never replaces an existing blob.
func (s *Server) put(w http.ResponseWriter, r *http.Request) {
	t, path, ok := s.ticket(w, r, "put")
	if !ok {
		return
	}
	if t.Max <= 0 || r.ContentLength > t.Max {
		http.Error(w, "too large", http.StatusRequestEntityTooLarge)
		return
	}
	tmp, err := os.CreateTemp(s.Dir, ".upload-*")
	if err != nil {
		s.fail(w, err)
		return
	}
	defer os.Remove(tmp.Name()) // no-op once linked into place

	// Read one byte past the limit to tell "exactly max" from "too large".
	n, err := io.Copy(tmp, io.LimitReader(r.Body, t.Max+1))
	if err == nil && n > t.Max {
		tmp.Close()
		http.Error(w, "too large", http.StatusRequestEntityTooLarge)
		return
	}
	if err == nil {
		err = tmp.Sync()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	// Link fails if the name exists, unlike rename.
	if err := os.Link(tmp.Name(), path); err != nil {
		if errors.Is(err, os.ErrExist) {
			http.Error(w, "exists", http.StatusConflict)
			return
		}
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusCreated)
}

func (s *Server) get(w http.ResponseWriter, r *http.Request) {
	t, path, ok := s.ticket(w, r, "get")
	if !ok {
		return
	}
	f, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		s.fail(w, err)
		return
	}
	// Images and videos may show inline (previews); everything else downloads.
	// The sandbox CSP set in headers keeps an uploaded HTML or SVG file inert.
	disposition := "attachment"
	ctype := "application/octet-stream"
	if r.URL.Query().Has("inline") && inlineType.MatchString(t.Type) {
		disposition, ctype = "inline", t.Type
	}
	w.Header().Set("Content-Type", ctype)
	w.Header().Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": t.Name}))
	// Files are write-once, so a ticketed URL can be cached by this browser.
	w.Header().Set("Cache-Control", "private, max-age=86400, immutable")
	http.ServeContent(w, r, "", info.ModTime(), f)
}

func (s *Server) del(w http.ResponseWriter, r *http.Request) {
	_, path, ok := s.ticket(w, r, "del")
	if !ok {
		return
	}
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) fail(w http.ResponseWriter, err error) {
	log.Printf("error: %v", err)
	http.Error(w, "server error", http.StatusInternalServerError)
}
