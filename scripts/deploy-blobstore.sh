#!/usr/bin/env bash
# Builds and (re)starts the blob service on the VPS with Docker Compose, in
# BLOBSTORE_DIR (e.g. ~/bhej-blobstore). Dockhand shows it as a stack.
# BLOBSTORE_DIR/.env (chmod 600) must hold BLOB_TICKET_KEY, the same value as
# on the Convex production deployment; this script never uploads it.
# Server details live in blobstore/.env.prod.local (git-ignored; see blobstore/.env.example).
#   scripts/deploy-blobstore.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/load-env.sh

load_env blobstore/.env.prod.local
: "${DEPLOY_HOST:?DEPLOY_HOST is not set in blobstore/.env.prod.local}"
: "${DEPLOY_PORT:?DEPLOY_PORT is not set in blobstore/.env.prod.local}"
: "${BLOBSTORE_DIR:?BLOBSTORE_DIR is not set in blobstore/.env.prod.local}"

echo "› Checks"
(cd blobstore && go vet ./... && go test -race ./...)

echo "› Upload"
rsync -avz --exclude files -e "ssh -p $DEPLOY_PORT" \
  --include Dockerfile --include compose.yaml --include go.mod --include '*.go' \
  --exclude '*_test.go' --exclude '*' \
  blobstore/ "$DEPLOY_HOST:$BLOBSTORE_DIR/"

echo "› Build and restart"
ssh -p "$DEPLOY_PORT" "$DEPLOY_HOST" "cd $BLOBSTORE_DIR && test -f .env && docker compose up -d --build && docker compose ps"
