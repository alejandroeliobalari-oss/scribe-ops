# Scheduling round two: change-only publish notices, planning proposals, day notes and virtual shifts

Round-two workstream 1: Pre-publish check (SCH1), Tell each scribe only what changed (SCH2), Regular schedule health (SCH4), Departure replacement planner (SCH5), Virtual (remote) shifts (SCH6), Suggest a regular schedule (SCH8), Day notes (SCH9), Coverage year view (SCH10), Calendar keyboard shortcuts (SCH11), Provider start and end dates (PRO5) and the Daily ops log (COM4).

**Everything is on; there are no new feature switches.** Ale asked (2026-12-17) to remove the on/off switches from Settings, so these ship switched on and add no Feature Flags.

**Publish tells each Scribe only what changed.** Each publish saves, per Scribe, the Shifts they were told about (`schedule_snapshots`, one JSON row per Scribe). The next publish compares that with their Shifts now (published, assigned, not started, up to the publish date) and sends one `schedule_changed` notice listing new, moved and removed Shifts; Scribes with no change hear nothing. With no new drafts the button reads "Send changes" and only does this. The very first publish after this shipped has no snapshots, so it reports only the Shifts it made visible. Past 20 Scribes, those with only new Shifts share one notice, to stay within D1's per-request query budget on the free plan. Publishing through an earlier date never moves the published date back.

**The pre-publish check informs, never blocks.** It runs the same Shift Warnings as assigning one Shift (shiftWarnings in shared), plus Site Training, do-not-pair and closed days, across every draft through the date, in a fixed number of queries.

**Planning only proposes; a manager approves each change (as docs/adr/0006).** Schedule health lists regular schedules whose Scribe leaves before the schedule ends, lacks Site Training, or has time off on more than half of next month's days, plus Providers starting or ending within 30 days. The departure planner ranks a replacement per regular schedule with Smart Assign (the next occurrence after the last day) and, on Approve, ends the schedule on the last day and starts a copy the next day with the chosen Scribe (or open). A suggested regular schedule is 3 or more one-off Shifts 7 days apart with the same Provider, Site, weekday and times, the latest within 3 weeks; on accept, the one-off Shifts from its start join it (pattern_id and slot set) so the generator makes no duplicates. Dismissed suggestions are remembered.

**Provider dates drive the generator.** A Provider's first and last day (`providers.start_date`, `end_date`) limit the days any of their regular schedules make Shifts; untouched future Shifts outside them are removed by the next sync, which runs when the dates are saved. Regular Scribes get a `provider_ending` notice 14 days before the last day, from the existing daily job (no new Cron Trigger).

**Day Notes and the Ops Log are one table.** `day_notes` holds `note` (one per day for everyone, division "", or per Division) and `log` (entries per Division per day). Chat (PR 36) had not merged, so the ops log is not a Chat channel; it can move there later. Senior roles write everything; Chief Scribes write their own Divisions and read the everyone-note. Free text goes through patientSafe().

**Virtual Shifts keep a Site.** `shifts.remote` and `weekly_patterns.remote` (the pattern's flag is copied to its Shifts). A remote Shift skips travel-time warnings, Site Training checks and the clock-in location check; it still belongs to its Provider's Division.

**The year view groups by UTC day.** Weeks start Monday, like the calendar; a late Sunday-evening Shift can land in the next week. Good enough for a year at a glance.

New tables `day_notes`, `schedule_snapshots`, `pattern_suggestion_dismissals`; new columns `providers.start_date`, `providers.end_date`, `shifts.remote`, `weekly_patterns.remote` (migration 0026, additive only).
