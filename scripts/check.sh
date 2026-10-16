#!/usr/bin/env bash
# Runs every part's checks: the backend's typecheck, lint and tests, the web
# app's typecheck, lint and tests, and the blob service's vet and tests. Run
# before committing.
set -euo pipefail
cd "$(dirname "$0")/.."

for dir in backend web; do
  echo "› $dir"
  npm --prefix "$dir" run check
done

echo "› blobstore"
(cd blobstore && test -z "$(gofmt -l .)" && go vet ./... && go test -race ./...)
