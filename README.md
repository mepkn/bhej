# Bhej

Send files and text between your own devices (phone, Mac, Windows) through your own server: no pairing, no same-network requirement.

## Features

- Send files (up to 100 MB), text and links; they appear on every signed-in device at once
- Android: install the web app from Chrome and **Bhej** shows up in the share sheet
- Desktop: drag files anywhere onto the window, paste screenshots or copied files, Ctrl/Cmd+Enter sends text
- Downloads are plain links, so phones use their own download manager
- Image thumbnails, clickable links, one-tap copy for text
- Uploads retry on flaky connections; a failed upload keeps a retry button
- Drops are deleted after 7 days unless pinned
- Sign-in: email + password, only for emails in `ALLOWED_EMAILS`; sign-up verifies the email with a
  6-digit code, and "Forgot password?" resets it with a code by email
- Tools for AI clients through [kunji](https://kunji.pknspace.com): `list_drops` and `get_drop` (recent
  drops, a whole text or a file's 24-hour download link), `send_text` (to your devices, from "AI (kunji)") and
  `set_drop_pinned`; nothing deletes drops or uploads files

## Stack

React 19 · TypeScript · Vite · Tailwind CSS v4 · shadcn/ui (Base UI) · Convex + Convex Auth · Go blob service · Vitest

## Development

Node 22.18+ (`.nvmrc`) and Go 1.25+. Dev uses a local Convex backend on this machine.

```bash
cd backend && npm install
npx convex dev                     # local backend; keep it running
npx convex env set SITE_URL http://localhost:5173
npx convex env set ALLOWED_EMAILS you@example.com
npx convex env set BLOB_URL http://127.0.0.1:8091
KEY=$(openssl rand -base64 32)
printf '%s' "$KEY" | npx convex env set BLOB_TICKET_KEY
printf 'BLOB_TICKET_KEY=%s\nBLOB_DIR=./data\n' "$KEY" > ../blobstore/.env.local
npm run setup:auth

../scripts/dev-blobstore.sh        # second terminal: blob service on :8091
cd ../web && npm install && npm run dev   # third terminal
```

See the `.env.example` in `backend/`, `web/` and `blobstore/`.

## Scripts

| Command | What it does |
|---|---|
| `scripts/check.sh` | Every part's checks: typecheck, lint, tests, `go vet`, `go test` |
| `scripts/dev-blobstore.sh` | Blob service for development (Vite proxies `/files` to it) |
| `scripts/deploy.sh` | Checks, deploys Convex to production, builds and uploads the site |
| `DRY_RUN=1 scripts/deploy.sh` | Preview the deploy; nothing is deployed or uploaded |
| `scripts/deploy-blobstore.sh` | Builds and restarts the blob service on the VPS (Docker Compose) |
| `backend/`: `npm run dev` / `check` / `setup:auth` | Convex dev, its checks, auth keys (`--prod` for production) |
| `web/`: `npm run dev` / `build` / `check` | Vite dev server, production build, its checks |
| `web/`: `node scripts/generate-icons.ts` | PNG app icons from `public/favicon.svg` |

## Deployment

- `scripts/deploy.sh` reads `backend/.env.prod.local` (`CONVEX_DEPLOY_KEY`) and `web/.env.prod.local`
  (`DEPLOY_HOST`, `DEPLOY_PORT`, `DEPLOY_DIR=/var/www/bhej`). Deploy key:
  `cd backend && npx convex deployment token create bhej-deploy --deployment praveen-nirmalkar:bhej:production --save-env .env.prod.local`.
- `scripts/deploy-blobstore.sh` reads `blobstore/.env.prod.local` (`DEPLOY_HOST`, `DEPLOY_PORT`,
  `BLOBSTORE_DIR=/home/pkn/bhej-blobstore`). On the VPS that folder holds `.env` (`BLOB_TICKET_KEY`,
  `BLOB_USER`) and `files/`, where the dropped files live.
- Code emails: `RESEND_API_KEY` on prod, set with `../scripts/set-resend-key.sh bhej` (reads the key
  from the clipboard; `../scripts/check-resend-keys.sh bhej` checks it). Locally the codes are only logged
  in the `convex dev` output.
- kunji: register bhej in kunji (Apps) with backend URL `https://<deployment>.convex.site`, then set
  `KUNJI_SECRET` (shown once) and `KUNJI_URL` (kunji's `.convex.site` URL) on the prod deployment.
- Caddy: `/etc/caddy/sites/bhej.caddy` is `blobstore/Caddyfile.snippet`. It sends `/files/*` to the blob
  service and serves the SPA with the usual `try_files {path} /index.html` fallback.

## How it works

- **Auth:** Convex Auth with the Password provider. `ALLOWED_EMAILS` is checked at sign-up/sign-in and on
  every request (`requireUserId` in `backend/convex/lib/access.ts`). Each user sees only their own drops.
  Sign-up sends a 6-digit code by email (`verify`), and "Forgot password?" sends one to reset (`reset`); both
  come from `backend/convex/otp.ts` through Resend, from `Bhej <noreply@send.pknspace.com>`.
- **Files:** `drops.startUpload` creates the drop and signs a short-lived ticket. The browser PUTs the bytes to
  `/files/<id>` on the blob service (`blobstore/`), which checks the ticket's HMAC and writes the file once.
  `drops.finishUpload` then marks the drop ready and every device sees it. `drops.list` attaches a 24-hour
  download link to each file (`/files/<id>?t=<ticket>`). The file bytes never pass through Convex.
- **Share sheet:** `web/public/manifest.webmanifest` declares a `share_target`. Chrome on Android POSTs the
  shared items to `/share`; `web/public/sw.js` stores them in Cache Storage and opens `/?share=<id>`, and
  `web/src/lib/share-inbox.ts` hands them to the uploader.
- **Cleanup:** an hourly cron (`drops.cleanup`) removes drops older than 7 days (unless pinned) and uploads
  that never finished, then deletes their files from the blob service.
- **Production env vars** (Convex): `JWT_PRIVATE_KEY`, `JWKS`, `SITE_URL=https://bhej.pknspace.com`,
  `ALLOWED_EMAILS`, `BLOB_URL=https://bhej.pknspace.com`, `BLOB_TICKET_KEY` (the same value as in the blob
  service's `.env`), `RESEND_API_KEY` (sends the codes; set with `../scripts/set-resend-key.sh bhej`),
  `KUNJI_SECRET` and `KUNJI_URL` (from bhej's page in kunji).
- **kunji tools:** `backend/convex/http.ts` adds kunji's `GET /kunji/tools`, `POST /kunji/access` and
  `POST /kunji/call` next to the auth routes. `backend/convex/lib/kunji.ts` is the shared app contract (secret
  check, input check, route wiring; copied between apps) and `backend/convex/kunji.ts` holds bhej's tools. kunji
  names the user by email; only a single verified, allowlisted `users` row counts, and each tool sees only that
  user's drops. `send_text` and `set_drop_pinned` share `insertText` / `setDropPinned` with the app's own
  `drops.addText` / `drops.setPinned`, so the limits and the unpin-restarts-the-clock rule match.
- **Code map:** `backend/convex/drops.ts` (feed, uploads, cleanup), `backend/convex/otp.ts` (code emails),
  `backend/convex/kunji.ts` + `lib/kunji.ts` (kunji tools), `backend/convex/lib/tickets.ts` +
  `blobstore/ticket.go` (the shared ticket format, tested against each other), `web/src/pages/FeedPage.tsx`,
  `web/src/components/DropItem.tsx`, `web/src/lib/uploads.ts`.
