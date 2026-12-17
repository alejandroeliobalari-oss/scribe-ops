# Today page, stale nudges, Ask Roster and mentions: computed first, AI only words

Round two workstream 7 (Ale, 2026-12-17): stale request nudges (AI1), Ask Roster (AI2), four more automation triggers (AI3), unusual-pattern alerts (AI4), Explain this shift (AI6), rule templates (AI7), Mention a manager (COM5) and a Today page for chiefs (MET1). They ship switched on with no feature switch (Ale, 2026-12-17). One API module, `/api/ai` (`routes/manager-ai.ts`, services in `manager-ai/`); shared rules in `packages/shared/src/manager-ai.ts`.

**The same rule as reports (docs/adr/0020, 0006):** everything a manager reads is computed by ordinary queries. The AI never answers from its own knowledge and never changes anything. Each AI step has a plain fallback, so Roster works the same when Workers AI is slow (6-second limit) or unavailable (local development).

- **Ask Roster** reads a question as one of ten ready-made questions (open shifts, who is working, a scribe's shifts, call-outs, who is off, not clocked in, late arrivals, coverage, hours, approvals) plus a date range and an optional Scribe, Provider or Site. Workers AI picks from those lists in JSON mode, choosing ids only from the names found in the question; a keyword reading (`planQuestion`) fills gaps and stands in without the AI. The answer comes from a query limited to the manager's Providers. The AI words one or two sentences from the computed sentence, which is shown under it. Questions are not stored or logged.
- **Explain this shift** lists the Shift's Activity Log entries plus its call-outs, running-late notices and clock-ins; the AI turns them into two or three sentences.
- **Unusual patterns** are counts, not a model: a Site's or Scribe's call-out or lateness rate over the last 4 weeks against the 12 weeks before. An alert needs 6+ Shifts in each window, 3+ events, a doubled rate and a rise of at least 10 points. One alert per subject per week (`unusual_alerts`), at most 5 per kind and scope a day; senior roles are told, and for a Scribe their chiefs too.

**Stale nudges.** A request waiting 48 hours reminds its owner: the Task's maker, otherwise the Chief Scribes of the Provider's Division (of the Scribe's Divisions for Scribe change requests), otherwise senior roles. Overtime goes to senior roles only. At 96 hours senior roles are told too. `stale_nudges` records each stage once per request. Each person gets one notification per hourly run that lists their new items, so a backlog is one ping. Tasks due later aren't stale. Time off isn't included: finding coverage for advance time off can rightly take weeks.

**Mentions.** "@Full Name", or "@First" when only one manager has that first name, in a Shift Comment, Task or chat message. Only managers can be mentioned. A manager who can't see the place isn't told (Shift: their Division; chat: who can read the channel; direct messages: only the two people). A chief mentioned in a Task can see that Task from then on. `mentions` keeps one row per message and person, so editing a Task doesn't notify the same person twice.

**Today page** (`/today`) is computed on each visit and refreshes every minute. A manager can make it the page Roster opens on (`users.start_page`); it applies once per visit, so the Calendar link still opens the Calendar.

**Automation rules** gain four triggers: missed clock-in, late time card correction, a requirement expiring within 30 days, and a proposed swap. They run through the existing rules engine (docs/adr/0022), so a new rule's first run only records what already matches. Eight rule templates add an ordinary rule in one tap.

No new Cron Trigger: stale nudges run in the hourly slot and unusual patterns in the daily one, both light (grouped counts, capped lists).

Tables (migration 0037, additive; renumbered from 0035 when the Client Wall took it): `stale_nudges`, `unusual_alerts`, `mentions`, and `users.start_page`. Notification kinds: `stale_requests`, `unusual_pattern`, `mention`.

Considered and rejected:
- Letting the AI write SQL for Ask Roster: it could read outside a chief's Divisions or invent numbers.
- One notification per stale request: a backlog would bury the bell.
- Notifying any name after "@" (scribes too): scribes talk to each other in Chat, and the ask was to reach managers.
