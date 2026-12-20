# Each company has its own time zone

Multi-company M2, 2026-12-20. Ale started the multi-company work (selling plan, phase 1; split in MULTI-COMPANY-BUILD-SPLIT.md). Until now every "today", every "at 7 AM" job and every pay period cutoff used one fixed zone, `ORG_TIMEZONE = "America/New_York"`, plus hidden `= ORG_TIMEZONE` defaults on helpers such as `dateIn`. A Pacific company would have seen tomorrow's date at 9 pm and got its morning emails at 4 AM. Migration 0073. Supersedes the "one zone app-wide" part of TDY3 (UI round 3 W4).

## Decision

- `orgs.timezone` (IANA, not null, default `America/New_York`). Existing companies, ScribeAmerica included, get Eastern from the default: nothing changes for them.
- **No hidden default.** `ORG_TIMEZONE` is gone. `orgToday`, `orgHour`, `orgZoneNote` (packages/shared/src/org-today.ts), `dateIn`, `shiftWhen`, `previewDue`, `taskDeadline`, `deadlineChip`, `deadlineReminder`, `myTaskState`, `onCallDateAt` and the time card `periodFor` all take the zone as an argument, so the compiler finds any caller that forgets. `DEFAULT_TIMEZONE` exists only for column defaults and a row that can't be read.
- **API**: `orgZone(d, orgId)` (apps/api/src/org-zone.ts) reads the zone, cached per database binding for 30 seconds; `setOrgZone` forgets it in this isolate, other isolates catch up within the 30 seconds. Routes use `todayOf(c)` / `zoneOf(c)`. Jobs that loop companies use `orgsWithZones(d)` and work out the hour and date **inside the loop**, per company (digest, report emails, risk check, confirmations, pay period close, time card reminders, portal emails, provider previews, check-ins, day summaries, task deadlines and the daily jobs). Two "one query for every company" jobs (provider ending, regular schedule ending) query a window a day wider each side and check each row against its own company's today.
- **Sites keep their own zone** for shift times, as before. A site's zone falls back to the company's (not Eastern) where a fallback exists; a new site, and sites made by an import, start in the company's zone unless one is picked. Booking hours for intro meetings start in the company's zone.
- **Web**: `/api/me` carries `orgTimezone`. `MeProvider` sets it in apps/web/src/lib/org-zone.ts before pages render, so `orgToday()`, `orgHour()` and `orgZone()` there need no argument. Settings labels that said "(Eastern)" now show the company's zone ("Send at (Pacific)").
- **Settings > Company > Time zone** (settings permission): US zones first, then every zone the browser knows; the API accepts only a zone the runtime can read. The change is logged in Activity. Not in Settings history, because that reverts whole rows and `orgs` holds more than settings (M1 adds the address and sign-in rule); M6 grows this page with name and logo.

## Consequences

- One extra indexed read per request at most (usually a cache hit), and one per company per job run (`orgsWithZones` reads them all at once).
- Changing the zone moves "today" at once; shifts already made keep their instants (they are stored in UTC with their site's zone).
- Tests: packages/shared/src/org-today.test.ts (Pacific vs Eastern across midnight and both DST changes) and apps/api/src/test/org-zone.test.ts (the setting, /api/me, new sites, and the daily email at each company's own 7 AM in winter and summer).
