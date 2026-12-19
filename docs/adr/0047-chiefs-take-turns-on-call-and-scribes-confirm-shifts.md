# Chiefs take turns on call, and scribes confirm their shifts

Round-three ideas, workstream 6 (chief daily operations): CHF1 on-call chief rota, SEN5 chief backup on days off, CHF2 tomorrow risk check, CHF3 call-out call list, SEC3 shift confirmations. Ale picked them on 2026-12-19. Everything ships switched on (no feature flags); migration 0055.

## On call (CHF1)

- The rota is one cell per Division per date (`on_call_shifts`, unique on org, date, Division). A date covers that evening and the night after, until the office opens; days without office hours are covered all day. `onCallDateAt()` in packages/shared/src/chief-ops.ts is the one rule.
- Office hours are a setting (Settings > Filling shifts, "Chief daily operations"; default Mon to Fri, 8 AM to 5 PM Eastern).
- `notify()` routes it: an **urgent** notice addressed to `{ managersOfShift }` outside office hours, when the Shift's Division has an on-call chief, goes urgently to that chief only. The Shift's other managers (its Division's chiefs and senior roles) still get it, as a normal notice that names who is on call, so nobody is woken twice. Everything else (non-urgent kinds, notices to named people, office hours, Divisions with nobody on call) is unchanged.
- A Call-out still waiting after "on-call first" minutes (default 15) reaches the other managers urgently, once (5-minute job, dedupe key `callout:<id>:on-call-escalated`). Other urgent kinds have no pending state, so they get the quiet copy only.
- Chiefs edit the rota for their own Divisions; senior roles for every Division they see. A chief can be on call only for Divisions they run; senior roles for any. "Repeat this week" copies a week forward, leaving filled days alone unless asked.
- The portal's call-out confirm step shows the on-call chief, with tap to text, outside office hours (issue #67: Ale wants chiefs' numbers always visible, as tap to message). The number is the one each manager sets in Settings > You for texts.

## Backup on days off (SEN5)

- Builds on Cover when away (ADM6, `delegations`). Each manager names one backup (`chief_backups`). On a day the manager is off, the backup is added to their notifications (`withCovers`) and, for a Chief Scribe, gets their Divisions in the session (`coveringFor`), exactly like a delegation, with no dates to set.
- "Off" is a day in `manager_days_off` (marked on Coverage, On call) or a whole day of approved time off on the manager's own scribe record. Partial-day time off doesn't count.

## Tomorrow risk check (CHF2)

- `risksOn()` lists a day's published Shifts with risks: open, not confirmed, new scribe (fewer than N finished shifts, default 5), the Provider's first Shift, a Training Shift, or over the weekly hours limit. The rules are `shiftRisks()`.
- Hourly job: at Settings hour (default 3 PM Eastern) each Chief Scribe gets one notification for their Divisions' risky Shifts tomorrow (`tomorrow_risks`, dedupe per date). Nothing is sent when tomorrow looks fine. Today shows the same list all day ("Tomorrow's risk check"), and an "On call" card.

## Call list (CHF3)

- From a Call-out or an open Shift (Coverage rows, Open shifts, Today's risk check): the Smart Assign order (minus the Scribe calling out) with each Scribe's phone, tap to call and tap to text with a drafted message.
- One tap per person saves an outcome (`call_list_outcomes`: no answer, left message, declined, said yes) and an Activity Log line on the Shift, so "Explain this shift" and the next chief see who was called. "Said yes" offers to assign.

## Shift confirmations (SEC3)

- Scribes confirm their Shifts for the next N days (default 7) on My schedule, one by one or all at once. A 10 AM reminder (`confirm_shifts`) has a one-tap Confirm all; it goes once a week, and once more for a Shift within the "warn" days (default 2) that is still unconfirmed.
- `shift_confirmations` keeps one row per Shift with the Scribe who confirmed it; it counts only while that Scribe is still on the Shift, so a reassignment asks again. Shifts posted for pickup or covered by time off aren't asked.
- Unconfirmed Shifts within the warn days show on Coverage ("Not confirmed yet") with call and text, and in the risk check.

## Not done

- No per-Division office hours (one set for the organization).
- No automatic phone calls; tap to call and text use the manager's own phone.
