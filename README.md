# Roster

An app for managing medical scribes across several sites: shifts, open shifts, provider updates,
WhatsApp announcements, intro meetings, directories, metrics, and an AI assistant that proposes
changes from email for approval and turns WhatsApp shift requests you share into Tasks. Scribes get a
small portal of their own: their schedule, picking up shifts, posting shifts and time off (docs/adr/0009). One web app (shadcn/ui, themed after Cloudflare Kumo), installable
from the browser on Mac and Android, with live sync everywhere.

- Vocabulary: [GLOSSARY.md](GLOSSARY.md). Use these terms in code and UI.
- Why things are the way they are: [docs/adr](docs/adr).
- How to add features: [CONTRIBUTING.md](CONTRIBUTING.md).

## Layout

| Path | What |
| --- | --- |
| `apps/web` | React + Vite + Tailwind v4 + shadcn/ui |
| `apps/api` | Cloudflare Worker (Hono), D1 via Drizzle, R2 for documents, Durable Object for live sync, Workers AI |
| `packages/shared` | Zod schemas, domain types and live/domain event contracts used by both |

## Run locally

```sh
pnpm install
cp apps/api/.dev.vars.example apps/api/.dev.vars
pnpm db:migrate:local
pnpm db:seed:local           # fake sites, providers, scribes, shifts
pnpm dev                     # api on :8787 (local mode), web on :5173
```

Open http://localhost:5173 and use the dev login box (local only):
`admin@scribeamerica.com` signs in as the Admin, `sam.rivera@scribeamerica.com` as a Scribe (who lands in the scribe portal).
Local mode has no Workers AI; features that need it must degrade gracefully when `env.AI` calls fail (Sheets then reads tabs by header names). To use the real AI locally: `npx wrangler login` once, then start the API without `--local` (`cd apps/api && npx wrangler dev --port 8787`, web with `pnpm --filter @scribe-ops/web dev`). Workers AI runs on your Cloudflare account and counts against its usage.

## Install on Mac and Android

There are no separate Mac or Android apps (docs/adr/0001). Open the web app and install it from the browser:
Chrome or Edge on Mac: the install icon in the address bar. Safari on Mac: File > Add to Dock.
Android (Chrome): menu > Add to Home screen > Install. It then opens in its own window with the Roster icon.
Once installed on Android, Roster shows up in the share sheet: share a WhatsApp message to Roster and it
opens with the text ready to turn into Tasks (docs/adr/0008). On a Mac, paste messages on the Tasks page instead.

## Rules that never bend

- No patient information anywhere (ADR 0004). Show `<NoPatientInfo />` on every notes field and upload.
- Every org-owned query filters on `org_id`; role checks happen in the API, not only the UI.
- The AI only proposes; nothing changes without Admin approval (ADR 0006).

## Live site

One Worker named `roster` serves the web app and the API from one free `*.workers.dev` address, so sign-in cookies work.
Its settings are `env.production` in `apps/api/wrangler.jsonc`.

**New versions publish themselves:** each merge to `main` runs the checks, applies D1 migrations to the live database and deploys
(`publish` in `.github/workflows/ci.yml`). It needs the `CLOUDFLARE_API_TOKEN` repository secret, a Cloudflare token with
Workers Scripts: Edit and D1: Edit; without it the job only warns. Migrations run just before the new code goes out, so keep them
safe for the version still running. To publish by hand: `pnpm deploy:live`.

**First time on a Cloudflare account**

1. `wrangler d1 create roster` and put the id in `env.production`.
2. Set `APP_URL` and `API_URL` there to `https://roster.<your workers.dev subdomain>.workers.dev`.
3. `pnpm deploy:live`.
4. In `apps/api`, run `wrangler secret put <NAME> --env production` for `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
   `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`; changing it later disconnects Google accounts) and `FIRST_ADMIN_EMAIL`.
   Never set `DEV_LOGIN`.
5. In Google Cloud, add the redirect URIs `<API_URL>/auth/google/callback` (sign-in) and `<API_URL>/api/email/google/callback`
   (Connect Google), and enable the Gmail, Calendar and Google Sheets APIs (Sheets reads directory Sheet Sources; "Open in Google Sheets" exports create
   new spreadsheets through the drive.file scope).
6. Preference Documents need R2: enable it in the Cloudflare dashboard, `wrangler r2 bucket create roster-docs`, add a `DOCS`
   entry under `r2_buckets` in `env.production`, and deploy. Until then uploads say storage isn't turned on.
7. Phone notifications (web push): generate a VAPID key pair once (`npx web-push generate-vapid-keys`) and run `wrangler secret put` for `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (e.g. `mailto:you@example.com`). Until then the bell works but "Notifications on this device" says it isn't set up.
8. Texts and the WhatsApp Business number are off until switched on in Settings > Notifications and messaging, and each needs its own secrets: `TELNYX_API_KEY` (or `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN`) and `SMS_FROM_NUMBER`; `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` (webhook `<API_URL>/webhooks/whatsapp`). These are Roster's shared numbers; a company can have its own (docs/adr/0073). See docs/adr/0017.
9. Owner console (`/owner`, docs/adr/0071): `wrangler secret put ROSTER_STAFF_EMAILS` with the emails of the people who run Roster, commas between. Until then only `FIRST_ADMIN_EMAIL` can open it.

## Operations

- Settings > Features turns new features on for one Division or everyone (docs/adr/0015).
- Settings > Security: your devices, Idle Sign-Out, Retention, error alerts, Backups and the Activity Log export (docs/adr/0016).
- Restoring data: [docs/runbooks/restore.md](docs/runbooks/restore.md). Nightly backups are off until R2 is enabled; D1 Time Travel covers the last 7 days.
- Errors show in Cloudflare (Workers & Pages > roster > Logs) and under Settings > Security; senior managers get a bell notification and an email.
- The free plan allows 5 Cron Triggers per account and Roster uses 3: add nightly jobs to `scheduled()` in `apps/api/src/index.ts`, never a new cron.
- Staging: a second Worker and database for trying a change first, deployed by hand with `pnpm deploy:staging` ([docs/runbooks/staging.md](docs/runbooks/staging.md)).

