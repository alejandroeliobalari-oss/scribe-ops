#!/usr/bin/env bash
# Starts a fresh, seeded API (port 8788) and the web app (port 5174) for the e2e suite,
# without touching your own local database. Playwright runs this (playwright.config.ts).
set -euo pipefail
cd "$(dirname "$0")/.."
STATE="$PWD/e2e/.state"
rm -rf "$STATE"
export WRANGLER_SEND_METRICS=false
( cd apps/api
  npx wrangler d1 migrations apply scribe-ops --local --persist-to "$STATE" >/dev/null
  npx tsx scripts/seed.ts > "$STATE/seed.sql"
  npx wrangler d1 execute scribe-ops --local --persist-to "$STATE" --file "$STATE/seed.sql" >/dev/null )
( cd apps/api && exec npx wrangler dev --local --port 8788 --persist-to "$STATE" --var DEV_LOGIN:1 ) &
cd apps/web && ROSTER_API_ORIGIN=http://localhost:8788 ROSTER_WEB_PORT=5174 exec npx vite --strictPort
