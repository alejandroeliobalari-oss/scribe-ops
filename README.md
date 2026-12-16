# Scribe Ops

An app for managing medical scribes across several sites: shifts, open shifts, provider updates,
WhatsApp announcements, intro meetings, directories, metrics, and an AI assistant that proposes
changes from email for approval. One web app (shadcn/ui, themed after Cloudflare Kumo), wrapped
for Mac and Android, with live sync everywhere.

- Vocabulary: [GLOSSARY.md](GLOSSARY.md). Use these terms in code and UI.
- Why things are the way they are: [docs/adr](docs/adr).
- How to add features: [CONTRIBUTING.md](CONTRIBUTING.md).

## Layout

| Path | What |
| --- | --- |
| `apps/web` | React + Vite + Tailwind v4 + shadcn/ui |
| `apps/api` | Cloudflare Worker (Hono), D1 via Drizzle, R2 for documents, Durable Object for live sync, Workers AI |
| `packages/shared` | Zod schemas, domain types and live/domain event contracts used by both |
| `apps/android` | Capacitor wrapper + home-screen widget ([README](apps/android/README.md)) |
| `apps/mac` | Tauri wrapper ([README](apps/mac/README.md)) |

## Run locally

```sh
pnpm install
cp apps/api/.dev.vars.example apps/api/.dev.vars
pnpm db:migrate:local
pnpm db:seed:local           # fake sites, providers, scribes, shifts
pnpm dev                     # api on :8787 (local mode), web on :5173
```

Open http://localhost:5173 and use the dev login box (local only):
`admin@scribeamerica.com` signs in as the Admin, `sam.rivera@scribeamerica.com` as a Scribe.
Local mode has no Workers AI; features that need it must degrade gracefully when `env.AI` calls fail.

## Rules that never bend

- No patient information anywhere (ADR 0004). Show `<NoPatientInfo />` on every notes field and upload.
- Every org-owned query filters on `org_id`; role checks happen in the API, not only the UI.
- The AI only proposes; nothing changes without Admin approval (ADR 0006).

## Deploy (first time)

1. `wrangler d1 create scribe-ops` and put the id in `apps/api/wrangler.jsonc`; `wrangler r2 bucket create scribe-ops-docs`.
2. Create a Google OAuth client (Web), redirect URI `https://<api>/auth/google/callback`. Set `GOOGLE_CLIENT_ID`, `FIRST_ADMIN_EMAIL`, `APP_URL`, `API_URL` vars and `wrangler secret put GOOGLE_CLIENT_SECRET`.
3. `wrangler d1 migrations apply scribe-ops --remote`, `pnpm --filter @scribe-ops/api deploy`, deploy `apps/web/dist` to Cloudflare Pages with `VITE_API_URL` set.
