#!/usr/bin/env bash
# Starts a fresh, seeded API (port 8788) and the web app (port 5174) for the e2e suite,
# without touching your own local database. Playwright runs this (playwright.config.ts).
set -euo pipefail
cd "$(dirname "$0")/.."
STATE="$PWD/e2e/.state"
rm -rf "$STATE"
export WRANGLER_SEND_METRICS=false
( cd apps/api
  mkdir -p "$STATE"
  # Every migration and the seed go in as one file: "wrangler d1 migrations apply" takes over half a minute.
  for f in migrations/*.sql; do cat "$f"; echo; done > "$STATE/seed.sql"
  npx tsx scripts/seed.ts >> "$STATE/seed.sql"
  # A second, self-started company for the owner console flows (docs/adr/0071). It has one manager and no data.
  cat >> "$STATE/seed.sql" <<'SQL'
INSERT INTO orgs (id, name, slug) VALUES ('org_bright', 'Bright Clinics', 'bright-clinics');
INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_bright', 'org_bright', 'dana@bright.example', 'Dana Cole', 'account_manager');
UPDATE orgs SET created_by_user_id = 'usr_bright' WHERE id = 'org_bright';
SQL
  npx wrangler d1 execute scribe-ops --local --persist-to "$STATE" --file "$STATE/seed.sql" >/dev/null )
( cd apps/api && exec npx wrangler dev --local --port 8788 --persist-to "$STATE" --var DEV_LOGIN:1 --var ROSTER_STAFF_EMAILS:owner@roster.example ) &
cd apps/web && ROSTER_API_ORIGIN=http://localhost:8788 ROSTER_WEB_PORT=5174 exec npx vite --strictPort
