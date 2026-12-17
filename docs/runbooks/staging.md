# Staging

A second copy of Roster at `https://roster-staging.alejandro6032.workers.dev`, with its own
database, for trying a change before it reaches the live site. It is set up in
`apps/api/wrangler.jsonc` under `env.staging`.

## What is different from live

- **Its own database** (`roster-staging`). It never touches live data. Put only made-up data in it,
  never patient information and never a copy of the live database.
- **No scheduled jobs.** The free Cloudflare plan allows 5 Cron Triggers per account and the live
  site uses 3, so staging has none. Shift generation, reminders, the assistant inbox and the nightly
  jobs only run on live.
- **Not published automatically.** Merges to `main` publish live only. Staging is deployed by hand.

## One-time setup

1. Create the database and copy the id it prints:
   `pnpm --filter @scribe-ops/api exec wrangler d1 create roster-staging`
2. Paste the id into `env.staging.d1_databases[0].database_id` in `apps/api/wrangler.jsonc`
   (it says `REPLACE_WITH_STAGING_D1_ID`) and commit it.
3. Set its secrets (use a new `TOKEN_ENCRYPTION_KEY`, not the live one):
   `pnpm --filter @scribe-ops/api exec wrangler secret put <NAME> --env staging` for
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `FIRST_ADMIN_EMAIL`.
   Never set `DEV_LOGIN`.
4. In Google Cloud Console, add the redirect URI
   `https://roster-staging.alejandro6032.workers.dev/auth/google/callback` to the same OAuth client.

## Deploying a branch to staging

From the branch you want to try: `pnpm deploy:staging`. It builds the web app, applies any new
database migrations to the staging database, then deploys. Check
`https://roster-staging.alejandro6032.workers.dev/health` answers.

Because migrations run on staging first, a migration that fails there will not reach live. Keep
migrations additive (add first, drop or rename in a later release) so the live site and staging can
run different code against the same shape of database.
