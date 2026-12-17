# Attendance comes from clock taps per Shift; people and provider tools hang off Scribes and Providers

Workstream 7 adds clock in/out, lateness and no-shows, a payroll timesheet, hours reconciliation and overtime approval, plus people tools (training, onboarding, requirements, offboarding, notes, skills, retention risk, probation) and provider tools (onboarding checklist, satisfaction pulse, read-only link). Workstream 8 (reports) reads these tables, so they are described here.

**One Attendance Record per Shift.** `attendance_records` has one row per Shift (unique `shift_id`) with the Scribe, `clock_in_at` and `clock_out_at` (UTC ISO), `status` (`present`, `late`, `no_show`, `excused`, or null while only clocked in), `late_minutes`, `source` (`clock` when the Scribe tapped, `manager` when a manager set or corrected it), the distance from the Site in meters at each tap, `far_from_site`, and a short note. A Shift with no row is either upcoming or "Not clocked in" (derived, see `attendanceState()` in packages/shared/src/attendance.ts); nothing is written for it, so turning clock-in on never fills the table with false no-shows. Late = clocked in more than the grace minutes after the start.

**Location: distance only.** Settings > Attendance picks how a tap checks location: one tap with none, check and flag when far (the default while Ale decides), or refuse when far. The phone sends its position once; the API keeps only the distance to the Site, never coordinates. Sites get optional `latitude`/`longitude`; a Site without them is never refused or flagged.

**Timesheet hours, in order of trust:** an approved time card correction (`time_card_corrections`, built by the time card thread; the correction wins over the clock so the Scribe's request stays intact), then manager-set times, then the clock, then the schedule (flagged "Not clocked in"). No-shows and excused Shifts pay 0. Overtime is hours past the weekly limit (Settings > Schedule) in Sunday-to-Saturday weeks, in the order worked. Pay periods reuse Settings > Time off (`time_off_rules`). Ale chose a standard column set for now (2026-12-17) and may send a Workday sample to match later. Reconciliation lists Shifts whose clocked hours differ from the schedule by more than the setting, or that nobody clocked.

**Overtime approval replaces the warning for Chief Scribes.** When a Shift gets a Scribe and that crosses an overtime limit, an `overtime_approvals` row (`pending`) is made and senior roles are asked to approve. A senior role's own assignment is approved at once. Denying takes the Scribe off the Shift, which reopens it. This changes 0010's "overtime only warns" for assignments made by Chief Scribes and by the generator; portal pickups still only warn, since a manager already approves those.

**Training Shifts.** A trainee shadows a trainer: `training_shifts` links the trainee's own Shift (same Provider, Site and time as the trainer's) to the trainer and the trainer's Shift, with `kind` `shadow` or `reverse_shadow`. They are ordinary Shifts, so hours, warnings and the portal work unchanged; the portal's training card counts them.

**People columns on `scribes`:** `employee_id` (payroll), `skills` (tags), `onboarding_stage` (`offer`, `paperwork`, `training`, `shadowing`, `solo`, null = not onboarding) and `onboarding_stage_at`, `probation_reason`, `probation_review_on`. Providers get `needed_skills`, `onboarding` (checklist item to date done) and `share_token_hash`.

**Requirements are names and dates only** (0004): `requirement_types` (name, renewal months or none, reminder days, required before starting) and `scribe_requirements` (completed on, expires on). Ale chose a starter list (2026-12-17): Site badge, HIPAA training, Flu shot, TB test (12 months each) and Background check (no expiry), editable in Settings. No results, reasons or health details are ever stored.

**Offboarding starts when an LDA is confirmed.** `offboarding_items` holds a fixed checklist per Scribe (badge, reassign Shifts after the last day, tell Providers, exit conversation, access off), created the first time the People page or the daily job sees a confirmed Last Day Available.

**Manager Notes** (`scribe_notes`) are managers-only, never shown in the portal, and pass the patient-info guard (0015).

**Retention risk is computed, not stored:** hours in the last 4 weeks against the 8 weeks before, and drops (Posted Shifts, Time Off Requests, call-outs) rising.

**Provider links are signed tokens like Booking Links.** The read-only schedule link and the monthly pulse link carry a random token; only its SHA-256 is stored (`providers.share_token_hash`, `provider_pulses.token_hash`). The schedule page shows the next 14 days with Scribe first names; revoking deletes the hash. The pulse asks one 1-5 question and an optional comment, once per month (`provider_pulses`, unique per Provider and month), emailed through deliver() on the 1st when the `provider_pulse` flag is on.

**Jobs.** No new crons (free plan): requirement and probation reminders, stalled onboarding, offboarding start and the monthly pulse run in the daily dispatcher slot; missing clock-in alerts in the hourly one.

**Flags** (all off until turned on in Settings > Features): `attendance`, `overtime_approval`, `people_tools`, `provider_tools`, `provider_pulse`.
