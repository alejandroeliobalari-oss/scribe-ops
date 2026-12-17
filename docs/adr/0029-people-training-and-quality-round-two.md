# People, training and quality: computed plans, work-only scores, trainers sign off

Ale picked ten people ideas in round two (2026-12-17): hiring need calculator (PEO2), chart quality scores (PEO3), provider feedback on a scribe (PEO4), trainer sign-off (PEO5), trainer capacity (PEO6), skills matrix (PEO7), coaching plans (PEO8), retention by hiring month (PEO9), bulk edit scribes (ADM5) and departed scribe data cleanup (ADM6). They ship switched on: Ale asked (2026-12-17) to drop the feature switches, so none were added. Tables are in migration 0030; rules in `packages/shared/src/talent.ts`; API at `/api/talent`.

- **Hiring need is computed, not guessed** (as reports are, docs/adr/0020). Per Division and week: regular hours (Weekly Patterns of the Division's Providers) with no regular Scribe or whose Scribe's Last Day Available has passed, plus open one-off Shift hours, less trainees solo by then, divided by hours a week per Scribe. A hire needed in week W must be solo by W, start Weeks of training earlier and get an offer Weeks to recruit before that. All three numbers are in Settings > People.
- **Chart Audit** scores are numbers with an optional short note, never chart content (docs/adr/0004; every note is patient-safe). The scale (percent or 1 to 5) and target are settings. Any manager may log one, like Manager Notes: Chief Scribes audit charts.
- **Provider Ratings** come from the Provider's existing read-only link: the page lists Scribes who worked a finished Shift with them in the last 7 days, by first name and an opaque per-link reference (an HMAC of the token and Scribe id), never Roster ids. One rating per Provider, Scribe and week; it can be changed during the week.
- **Trainer Sign-off**: after a Training Shift ends, the trainer (a Scribe) is nudged hourly and ticks a checklist in the portal (Me > Training sign-offs). Items are copied when signed, so editing the checklist later doesn't rewrite history. Once N sign-offs have every item ticked (setting, default 3), the day after the last one is suggested as Solo From; a manager applies it. Managers can sign off for a trainer.
- **Trainer** capacity (how many trainees at once, which weekdays) only warns in Plan training; managers may go ahead.
- **Coaching Goals** remind their owner on the follow-up day (daily job, `people_followup` notification kind).
- **Bulk edit** follows docs/adr/0023: senior roles change Divisions; a Chief Scribe's skill and status changes skip Scribes outside their Divisions and say who was skipped.
- **Departed data cleanup** removes phone and personal email N months after the Last Day Available (default 6, a setting), nightly, and logs it in Activity. The work record (Shifts, hours, attendance) stays.

Jobs run from the existing hourly and daily Cron Triggers (free plan: no new crons) and are batched.

Considered and rejected: an AI hiring estimate (not explainable); a separate provider survey email for ratings (the link already exists and one more email lowers answers); blocking training plans when a trainer is full (chiefs know exceptions); deleting departed Scribes entirely (payroll and audit need the record).

## Addendum (2026-12-17): QAA Evals and Division review

Ale shared the team's sheets. A Chart Audit is a **QAA Eval**: charts reviewed plus a count for each
of 22 fixed items in three groups (Charting Completeness, TJC Compliance, Professionalism); the
total is the eval's deficiencies. Scores are optional. Counts only, never chart content.
Migration 0035 rebuilds `chart_audits` (score nullable, `counts` JSON, `deficiencies`).

Reports > Division review shows, per Division and in total (Chief Scribes: their own Divisions):
- Weekly (Mon-Sun): shifts expected (every published shift), shifts of Providers with a regular
  Scribe on a Weekly Pattern, shifts worked (assigned, less no-shows), staffing %, Providers with
  open shifts this week and next, fully trained and in-training Scribes (Solo From), need to hire
  (the PEO2 planner, 12 weeks).
- Monthly: shifts, open shifts, % coverage, trained, in training, LDAs in the next 30 days (from
  the month's last day, or today), charts reviewed, Scribes evaluated, Scribes with deficiencies.
