# Reports and briefings are computed; the AI only words a scribe summary

Workstream 8 adds reports (Division comparison, coverage per Provider, call-out patterns, overtime and incentive spend, headcount, hours saved), a coverage forecast, an unfilled-risk list, a Monday briefing email and a monthly leadership report (Ale, 2026-12-17).

**Numbers come from code, not a model.** Every figure is computed in `apps/api/src/metrics/reports.ts` from the same rows Metrics reads, so the emails and the page always agree and can be checked. The briefing and the monthly report are fixed templates filled with those numbers. The "likely to go unfilled" list (AI6) is plain statistics: how often past Open Shifts at the same Site on the same weekday got filled, and how often shifts with the same lead time did, with small groups pulled towards the overall rate. A model would be harder to explain and to trust, and the history is small.

**The AI only words the Scribe History Summary (AI7).** It gets counts and names (shifts, hours, call-outs, pickups, time off, kudos, main Sites and Providers), never notes, and is told to add nothing. If Workers AI fails, the same facts come back as a plain paragraph.

**Overtime** is hours scheduled past the weekly limit (Settings > Schedule) in each Sunday-to-Saturday week, charged to the shifts that crossed it. Roster has no pay rates, so spend shows overtime hours and Shift Incentive dollars, not total payroll.

**Emails** go from the hourly trigger (no new cron): the briefing on Mondays at the set hour (default 7 AM Eastern) to every manager, Chief Scribes scoped to their Divisions; the monthly report on the 1st an hour later to Senior Account Managers and Senior Chief Scribes (Ale's choice, editable in Settings > Reports). Both skip when Google isn't connected, and each is a Feature Flag that starts off.

**Chief Scribes** see reports for their Divisions' Providers only. Headcount and hours saved are org-wide, since Scribes and automation don't belong to a Division.
