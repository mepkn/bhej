#!/usr/bin/env bash
# Runs the blob service locally for development, on 127.0.0.1:8091 (Vite
# proxies /files there). Files go to blobstore/data/ (git-ignored).
# blobstore/.env.local (git-ignored) holds BLOB_TICKET_KEY, the same value as on
# the local Convex deployment.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/load-env.sh

load_env blobstore/.env.local
cd blobstore && exec go run .
