# Security controls, backups and error alerts without new vendors or cost

Workstream 1 of the ideas build (2026-12-17). Ale wants Roster to cost nothing to run until it is paid for, so everything here uses what the free Cloudflare plan and Ale's Google account already give.

**Backups.** A nightly job copies every table as SQL to Cloudflare R2 and keeps 30 days; Settings > Security also offers a download of one org's data at any time (no sessions or Google keys, never another org's rows). R2 isn't enabled on the account and Ale chose (2026-12-17) to leave nightly copies off until Roster is paid for, so the job sits behind the "Nightly backups" Feature Flag (off by default, org-wide only). Until then D1 Time Travel restores the database to any minute in the last 7 days (free plan). Restore steps: docs/runbooks/restore.md.

**Data retention.** Each night Roster deletes read notifications, processed email ids, the sent email log, automation counts and Activity Log entries older than the days set in Settings > Security (defaults 90, 90, 365, 730, 730; the Activity Log keeps at least a year for audits). Preference Documents are never deleted automatically.

**Error alerts.** Unexpected API errors and failed cron jobs are logged to Workers Logs (observability is on in production), counted by kind in ops_errors, and raised to the senior roles: a bell notification, plus an email from the connected Gmail to Settings > Security's alert address or every Senior Account Manager. One alert per kind of error every 6 hours. Only the first line of the message is kept, never request bodies (ADR 0004). Cron errors have no org, so every org sees them until there is a platform admin (workstream 9).

**Sessions.** Sessions record a device name ("Chrome on Mac") and when they were last used (written at most every 5 minutes). Everyone can list and sign out their own devices; managers with the team permission can sign a person out everywhere. Idle sign-out, for shared clinic computers, is a Feature Flag with the minutes in Settings > Security; the API ends idle sessions and the web app returns to the sign-in page.

**Rate limits.** The public Booking Link page (60 reads and 10 bookings per 10 minutes per IP) and starting Google sign-in (30 per 10 minutes) are limited with fixed-window counters in D1, answering 429 with Retry-After. No Rate Limiting binding, so nothing to configure.

**Activity Log export.** Managers with the team permission download the Activity Log as CSV for a date range; cells that a spreadsheet would run as formulas are defused. Downloads are themselves logged.

**Crons.** The free plan allows 5 Cron Triggers per account, and Roster uses 3. New nightly jobs run inside the existing daily trigger, and a staging Worker must not add crons.

**Staging.** `env.staging` is a second Worker (roster-staging) with its own D1 database and no crons, deployed by hand with `pnpm deploy:staging` (docs/runbooks/staging.md). Merges to main still publish live only; browser tests now also gate that publish.

**Browser tests.** e2e/ runs the key flows (sign-in, pickup, time off, announcements, settings) in Chromium on desktop and phone sizes against a fresh local database, with an axe WCAG 2.2 AA check on every page. Tenant isolation tests call every API route as another org's people and fail if any of its rows come back.

**What's new.** A small panel lists the latest release notes (packages/shared/src/releases.ts) once per person, worded for managers or scribes, behind the "What's new panel" Feature Flag (on by default).

Considered and rejected: Sentry or another error service (new vendor and account), Cloudflare's Rate Limiting binding (extra config per environment for one public page), and storing backups in D1 itself (a bad migration would take the backups with it).

**Update 2026-12-20:** Ale removed the What's new panel (and `releases.ts`, the `whats_new` flag). Release notes now live only in pull requests.
