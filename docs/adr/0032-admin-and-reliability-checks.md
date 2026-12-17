# Admin and reliability checks live on one System health page

Round two (Ale, 2026-12-17) picked six admin and reliability ideas: a data health check (LIV2), manager handover (ADM1), a quarterly access review (ADM2), settings history with revert (ADM4), a job heartbeat (OPS1) and a free-plan limits watch (OPS2). They share one senior-only page, **System health** (`/system`, settings permission; Access review and Handover need the team permission), and one API module, `/api/admin-health`.

They ship switched on with no feature switch: Ale asked (2026-12-17) to stop adding Settings > Features toggles.

**Data health** is computed on request from a few org-filtered queries and stores nothing. Each item links to the record (`?id=` opens it on Providers, Scribes and Sites).

**Settings history** is one middleware (`admin/settings-history.ts`), not a change to each settings route. For a PUT to a path listed in `AREAS`, it reads the settings rows before and after the route runs and stores each changed row in `settings_changes`. A new settings area is one line in `AREAS`. Cursors and timestamps that change on their own are ignored. **Put back** writes the old values of the fields that change touched, and only while those fields still hold what the change set. Otherwise it would silently undo a later change, so it answers 409 instead. A put-back is itself recorded.

**Access review** keeps one `access_reviews` row per org per quarter and one decision per manager, with their role and Divisions at the time. Remove does what Settings > Team's Remove does (signs out everywhere, keeps the account marked removed) with the same rules: nobody removes themselves, and only a Senior Account Manager removes another one. A review is complete when every current manager has a decision. Senior roles get a reminder on day 1 of the quarter and on day 30 if it isn't done.

**Manager handover** moves Division links, open Tasks the manager owns (`tasks.created_by`), automation rules that notify them, and future cover-when-away dates where they cover someone. Pending pickups, time-off requests and time card corrections are routed by Division, so they follow the Divisions and are only counted. Moving Divisions to a senior role changes nothing, because senior roles see every Division. A preview shows the counts first. The move is one D1 batch and is logged in `manager_handovers` and the Activity Log.

**Job heartbeat**: every job in `scheduled()` now runs through `job()` (`ops/heartbeat.ts`), which reports failures as before and upserts one `job_runs` row per run. A job with no finished run for two of its periods plus 10 minutes is overdue. The check runs every 5 minutes and alerts senior roles once per outage (the dedupe key holds the last finish). The 5-minute check can't catch the 5-minute trigger itself stopping. When everything stops, the page still shows how long ago each job ran.

**Free-plan limits watch**: daily caps are in `USAGE_LIMITS` (Workers Free on 2026-12-17: D1 5 million rows read and 100,000 written, 100,000 Worker requests, resetting at 00:00 UTC; D1 queries fail past the cap. Gmail: 2,000 sends a day). Gmail sends are counted by Roster in `sendEmail`. D1 and Worker numbers come from Cloudflare's GraphQL Analytics API, account-wide, once an hour. That only happens when the optional secrets `CLOUDFLARE_API_TOKEN` (a token with Account Analytics: Read) and `CLOUDFLARE_ACCOUNT_ID` are set. Without them the page says so and explains how to set them. At 80% senior roles get one notification per metric per day.

**No new Cron Trigger** (5 per account on the free plan, 3 used): the missed-job check runs in the 5-minute trigger, and the limits watch and access review reminder run in the hourly one. All of them are light. The heartbeat adds about 1,200 row writes a day (about 1% of the free cap).

Tables (migration 0033, additive): `job_runs`, `usage_daily`, `settings_changes`, `access_reviews`, `access_review_items`, `manager_handovers`. New notification kinds: `job_missed`, `usage_warning`, `access_review_due`.

Considered and rejected:
- A new Cron Trigger for the heartbeat: the free plan's trigger limit.
- Counting every request in D1 to measure usage: it would double the writes it is meant to watch.
- A trigger or hook in every settings route for history: easy to forget on the next route.
- Reverting whole rows: that would undo unrelated later edits.
