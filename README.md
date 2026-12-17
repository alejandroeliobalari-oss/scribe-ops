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

## Deploy (first time)

1. `wrangler d1 create scribe-ops` and put the id in `apps/api/wrangler.jsonc`; `wrangler r2 bucket create scribe-ops-docs`.
2. Create a Google OAuth client (Web), redirect URI `https://<api>/auth/google/callback`. Set `GOOGLE_CLIENT_ID`, `FIRST_ADMIN_EMAIL`, `APP_URL`, `API_URL` vars and `wrangler secret put GOOGLE_CLIENT_SECRET`.
   In the same Google Cloud project, enable the Gmail, Calendar and Google Sheets APIs (Sheets is read-only, for directory Sheet Sources).
3. `wrangler d1 migrations apply scribe-ops --remote`, `pnpm --filter @scribe-ops/api deploy`, deploy `apps/web/dist` to Cloudflare Pages with `VITE_API_URL` set.

## Operations

- Settings > Features turns new features on for one Division or everyone (docs/adr/0013).
- Settings > Security: your devices, Idle Sign-Out, Retention, error alerts, Backups and the Activity Log export (docs/adr/0014).
- Restoring data: [docs/runbooks/restore.md](docs/runbooks/restore.md). Nightly backups are off until R2 is enabled; D1 Time Travel covers the last 7 days.
- Errors show in Cloudflare (Workers & Pages > roster > Logs) and under Settings > Security; senior managers get a bell notification and an email.
- The free plan allows 5 Cron Triggers per account and Roster uses 3: add nightly jobs to `scheduled()` in `apps/api/src/index.ts`, never a new cron.
