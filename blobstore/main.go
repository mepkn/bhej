// Command blobstore serves the files dropped into Drop from disk.
//
// Environment:
//
//	BLOB_DIR          directory for blobs (created 0700 if missing)
//	BLOB_TICKET_KEY   base64 key shared with Convex (at least 32 bytes)
//	LISTEN_ADDR       default 127.0.0.1:8091 (Caddy proxies /files/* here)
package main

import (
	"encoding/base64"
	"log"
	"net/http"
	"os"
	"time"
)

func main() {
	dir := os.Getenv("BLOB_DIR")
	if dir == "" {
		log.Fatal("BLOB_DIR is required")
	}
	key, err := base64.StdEncoding.DecodeString(os.Getenv("BLOB_TICKET_KEY"))
	if err != nil || len(key) < 32 {
		log.Fatal("BLOB_TICKET_KEY must be base64 of at least 32 bytes")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		log.Fatal(err)
	}
	addr := os.Getenv("LISTEN_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8091"
	}
	s := &Server{Dir: dir, Key: key, Now: time.Now}
	srv := &http.Server{
		Addr:              addr,
		Handler:           s.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       5 * time.Minute, // 100 MB on a slow mobile link
		WriteTimeout:      5 * time.Minute,
		IdleTimeout:       time.Minute,
		MaxHeaderBytes:    16 << 10,
	}
	log.Printf("blobstore listening on %s, dir %s", addr, dir)
	log.Fatal(srv.ListenAndServe())
}
