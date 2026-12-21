# Company wall: proven by tests, and jobs that take turns across companies

Multi-company M3, 2026-12-20. Roster becomes one shared app for many companies (selling plan phase 1, /mnt/project-files/scribe-app/MULTI-COMPANY-BUILD-SPLIT.md). Before a second company signs in, every company must be walled off from every other, and the scheduled jobs must keep working when there are many companies on the free plan. Builds on docs/adr/0016 (the first tenant isolation test) and docs/adr/0032 (job heartbeat). Migration 0074. M1 (company record and sign-in, 0072/0067) and M2 (time zones, 0073/0068) run alongside.

## The wall test (`apps/api/src/test/tenant-isolation.test.ts`)

- Two companies get the same demo data under different ids. On top of the seed, `test/org-fill.ts` walks the Drizzle schema and puts one **marked row in every company-owned table** (172 today): ids and free text start with `mka_` for company A and `mkb_` for company B. A table is company-owned when it has `org_id`, or a required foreign key to a company-owned table. New tables are covered automatically; the test fails if a table can't take a marked row.
- Signed in as each kind of user in company A (Senior Account Manager, Senior Chief, Chief Scribe, Scribe, Client login, Provider login), every `/api` route is called: with company B's ids in place of each path parameter (picked by the table the parameter names), and writes once with an empty body and once with B's ids in every usual field.
- Senior roles then send every write with a valid company A body, swapping one field at a time to company B's record (a Task linked to B's Scribe, a Shift given B's Site, ...).
- It fails when: an answer contains a company B id or marked text the caller didn't send; company B's data changes at all; any company A row ends up pointing at company B; a live update or chat message goes to another company's hub or names company B; a live socket joins anything but its own company's hub and channels.
- Proven to catch leaks: a list query without its `orgId` filter and a Task link check without one were both planted and both failed the test.
- `ISOLATION_ROUTES=<regex>` narrows the routes for local debugging only.
- TODO for M7 (companies with or without clients): seed company B as an in-house company (no Client level) once the Client level can be removed; main can't yet.

## Queries that never mention the company (`ops/org-filter-scan.ts`, `ops/company-wall.test.ts`)

A heuristic check: a `.from(t)`, `.update(t)` or `.delete(t)` on a company-owned table whose statement never names `orgId` is listed. 341 such queries exist today, nearly all by an id already checked against the company a line earlier. They are recorded per file and table in `ops/org-filter-baseline.json`; CI fails when a file gains one. Fix it with an `orgId` filter, or, if it is safe, say why in a comment and refresh the list with `UPDATE_ORG_FILTER_BASELINE=1`.

## Keys that were shared across companies

- **Error log**: an error's signature didn't include the company, so the same failure in two companies landed on the first company's row (its message and count shown on that company's System health). The signature now includes the company.
- **Assistant email**: `processed_emails` was keyed by Gmail message id alone and Suggestions were unique by (message id, kind). A message id is only unique within one mailbox, so both are now per company.
- Left global on purpose: random tokens (calendar feed, provider pulse, site emergency, booking) are looked up by token and carry their company; a push subscription belongs to one browser and moves to whoever signs in there last. Users' and Scribes' emails are M1's.
- Every other unique index is on rows of one parent that belongs to one company (Shift, Scribe, chat channel, user), so it is per company already.

## Stored files

Credential documents are stored under `<orgId>/credentials/...` (docs/adr/0058). `serveFile` now takes the viewer's company and refuses any key outside `<orgId>/`, whatever row pointed at it.

## Rate limits per company

The public pages' limits stay per IP. Signed-in AI features (Ask Roster, explain a shift, insights, the command bar, help answers, Task rule tests, WhatsApp drafts and translation, check-in packs, preference summaries, running the assistant inbox) are now counted **per person (60 an hour) and per company (600 an hour)**, so one person can't use up their company's share and one company can't use up what every company shares (Workers AI's daily allowance). A 429 from the company limit says so in `x-roster-limit: company`. Ordinary pages aren't limited: a counter write on every request would cost more than it protects on the free plan.

## Jobs for many companies (`ops/org-batch.ts`)

- Every scheduled job that works company by company (27 loops) gets its list from `orgsForRun(env, loop)` instead of reading every row of `orgs`; the old `limit(20)` caps are gone.
- While there are at most `JOB_ORGS_PER_RUN` companies (default 25), that is every company on every run, so nothing changes for ScribeAmerica.
- Past that, each loop takes the next slice after its cursor (`job_org_cursors`) and wraps around, so one run stays inside the free plan's 10 ms CPU and 50 sub-requests per run and every company gets its turn.
- `job()` records in `job_runs` how many companies the run took, how many there are, and their ids (at most 50). System health shows "3 of 40 companies, the rest take turns" once there is more than one company.
- Per-company checks inside each loop (the 7 am / digest hour checks M2 moves to each company's time zone) stay inside the loop.

### When Workers Paid and Queues become needed

Taking turns is fair, but a job that must run for **every** company at a set local hour (Sunday email, 7 am digest, pay period reminders, shift reminders) misses companies whose turn doesn't fall in that hour once there are more companies than one run can take. Then (roughly past 25 companies, or sooner if the limits watch shows CPU or sub-request warnings) move to Workers Paid (30 s CPU, 1,000 sub-requests) and raise `JOB_ORGS_PER_RUN`; past a few hundred companies, have each cron put one Queue message per company and do the work in the consumer. `orgsForRun` is the one place to change.

## Not in this step

- Alerts about missed jobs and app-wide errors still go to every company's senior roles; they belong in the owner console (M5).
- Suspended companies (M1's status, M5's action) should be skipped by `orgsForRun`.
