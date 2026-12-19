# Leadership tools: Roster counts, the AI only words it, and chiefs approve what scribes see

Round-three ideas, workstream 7 (Senior Chief and leadership): SEN1 weekly chief check-in pack, SEN2 regular scribe board, SEN3 Division goals, SEN4 end-of-day summaries, CHF4 new scribe check-in reminders, CHF5 preference sheet summary. Ale picked them on 2026-12-19. Everything ships switched on (no feature flags); migration 0056. One new page, Leadership (`/leadership`), with tabs Check-in pack, Regular scribes, Goals and End of day.

## Numbers (SEN1, SEN3)

- One loader (`leadership/numbers.ts`) reads a span once and counts any part of it per Division: fill rate (Shifts with a Scribe out of published, not cancelled Shifts, by Site-local date), time to fill (median hours from `opened_at` to `filled_at`), call-outs (not withdrawn or denied) and late time card corrections (`late`, not withdrawn, by work date).
- Goals (`division_goals`, one per Division and metric) are measured over this week (Sunday to Saturday) or this month, plus the last 6 whole weeks. Fill rate is higher-is-better; the rest lower-is-better. "Close" is within 5 points of a fill rate target, or up to a quarter (at least 1) over the others. `goalStatus()` in packages/shared/src/leadership.ts is the one rule.
- Senior roles set goals for any Division they see; a Chief Scribe for their own.

## Check-in pack (SEN1)

- Per Chief Scribe: the last 7 days to yesterday against the 7 before; approvals waiting now (the same counts as Today, for that chief); their overdue Tasks; goals; thank-yous to their Divisions' Scribes; topics to raise (`check_in_topics`, added by anyone who can open the pack, ticked off when done).
- Senior roles open any chief in a Division they see; a chief opens their own. It prints as one page.
- The AI gets counts only (never kudos messages or topic text) and words a short paragraph. Without the AI, the plain paragraph from the same facts stands in.

## Regular scribe board (SEN2)

- The regular scribe is not a new field: it is the Scribe on most of the Provider's current Weekly Patterns. Changing it edits those patterns and runs the same `syncPattern()` and domain events as the Regular schedules page, so future Shifts move and the usual schedule change notices go out.
- The backup is new (`provider_backups`, one per Provider) and changes nothing on the schedule.
- Flags: no regular (has patterns, nobody on them), no backup, only one trained scribe ("trained" = worked with the Provider in the last 6 months or on their current pattern, the same idea as staffing risk, docs/adr/0045).
- Drag and drop needs a mouse; everyone (phones, keyboards, screen readers) uses the Change button and a list.

## End-of-day summaries (SEN4)

- Hourly job: at the end of office hours on office days (the Chief daily operations setting, docs/adr/0047) each Chief Scribe gets a saved draft (`day_summaries`, one per chief and date) and a `day_summary` notification.
- The draft is plain sentences from facts in their Divisions that day: call-outs, open Shifts filled that day, still open and open in the next 2 days, check-out issues (`shift_check_outs`, docs/adr/0049) and client concerns raised for their Divisions' Clients. Names and counts only.
- Sending notifies the Senior Chief Scribes (or, with none, the account managers) once; later edits keep it sent without telling anyone again. Senior roles see every chief's sent summary for a day and who hasn't sent.

## New scribe check-ins (CHF4)

- First solo Shift = the Scribe's first worked, published Shift that isn't a Training Shift, on or after their solo date. Daily job makes `scribe_check_ins` for day 1, week 1, day 30 and day 90, each with a Task for a Chief Scribe of the Scribe's Divisions (else a Senior Chief), and a `task_assigned` notice.
- A milestone more than 7 days past is skipped, so Scribes who went solo before this shipped don't get a pile of old Tasks.
- Marking one done (Today, "New scribe check-ins") saves the note to Manager Notes and closes the Task.

## Preference sheet summary (CHF5)

- Source: an uploaded Preference Document when R2 is on (text files read as they are; others through Workers AI `toMarkdown`), or pasted text. The sheet text is used once and never stored.
- The AI writes 5 points; any point the patient-information guard blocks is dropped. Without the AI, the sheet's first lines stand in for the chief to edit.
- `preference_summaries` holds one per Provider. Only an approved summary reaches Scribes, on the Prep Card ("Key preferences"). Editing without approving puts it back to draft.

## Not done

- No per-chief office hours for the end-of-day draft (one organization setting).
- The pack is not emailed; it's opened on Leadership (and printed).
- Goals only use the four metrics above.
