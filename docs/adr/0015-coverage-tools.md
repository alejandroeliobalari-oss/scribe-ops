# Coverage tools: ranked suggestions, approved drafts, call-outs with chief approval, swaps

Ale asked (2026-12-17) for every idea in the "Open shifts and coverage" workstream. The decisions that shape it:

**Smart Assign ranks, it never assigns on its own.** One pure function (rankCandidates in packages/shared/src/coverage.ts) scores each Scribe for a Shift: pending request, the Provider's preferred Scribe, how often they worked together in the last 180 days, Site Training, standby that day, hours already that week, overtime, and the Division they usually work in. Conflicts, time off, Last Day Available, In Training, On Probation and do-not-pair rule a Scribe out of suggestions; a manager can still assign anyone by hand. The API loads every fact in a fixed number of queries (coverage/facts.ts) because D1 limits queries per request.

**Auto-draft proposals live on the Coverage page, not the Review Queue.** The split asked for Suggestions in the Review Queue (docs/adr/0006), but Review is senior-only and Chief Scribes do the scheduling. A draft is a deterministic ranking, not AI, so it is stored as coverage_drafts rows a manager approves one by one or all at once. Nothing changes until then, which keeps the spirit of 0006.

**Call-outs need the Chief Scribe (Ale's workflow).** A Scribe taps "I can't make it" on a Shift today or tomorrow. Their Chief Scribe is told at once (urgent: push and SMS through notify() once workstream 6 sends them) and approves. If the chief hasn't answered within a setting (30 minutes by default), the Scribe confirms they told the chief and the Provider. Either way the day's Shifts then become Short Notice Time Off (docs/adr/0012): Posted, kept by the Scribe until someone takes them, announced as urgent, and standby Scribes are asked. This replaces the one-tap call-out that posted straight away. Workstream 5 (docs/adr/0014) also made a Time Off Request starting today or tomorrow a Call-out that posts at once; Ale chose (decision card, 2026-12-17) that those go through this approval flow too, so the portal's time-off form creates one call-out per day with Shifts. With Call-outs turned off in Settings > Coverage, it falls back to posting at once.

**Do-not-pair blocks portal pickups; preferences don't restrict anything else.** A Provider's do-not-pair Scribe can't ask for or claim that Provider's Shifts and is never suggested. Preferred only raises the ranking.

**Fair First Claim caps First Claim pickups**, by default 3 Shifts with a bonus per Scribe per Sunday-to-Saturday week. Shifts Posted for time off are exempt: a colleague is helping.

**Shift Swaps need both Scribes and a manager.** Same eligibility as Smart Assign on both sides. On approval both Shifts change hands in one D1 batch, after checking each still belongs to its Scribe.

**Escalation ladder** on the existing 5-minute cron: re-announce after 24 hours open, alert the Chief Scribe with a suggested bonus after 48 hours, both sooner when the Shift starts within 48 hours. The morning Open Shift Digest email is off until Ale turns it on, and is skipped while Google isn't connected so the outbox never fills with emails to send by hand.

Considered and dropped: cross-division borrowing. Scribes aren't tied to Divisions and already see every Open Shift; Ale chose to skip it for now.
