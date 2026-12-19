# Notifications are set per kind, snoozes are personal, and "what changed" comes from the Activity Log

Ale picked these round-three ideas on 2026-12-19: My notifications on one page (EVE8), What changed since I last looked (EVE3), Snooze tasks and requests (EVE9) and a Feature usage report (TRU2). Migration 0052.

## My notifications (EVE8)

- `notification_prefs` gains `channel_off` (kinds turned off for push, email and texts separately), quiet hours (`quiet_start`, `quiet_end`, "HH:MM" in the organization's time zone) and `digest` (one email a day). The older `muted` list (off everywhere) is still honoured; the new screen folds it into the per-channel lists and saves an empty `muted`. Older clients that send only the first five fields keep the new settings as they were.
- One table on Settings > You (managers) and `/notifications` in the scribe portal lists every kind the person can get, grouped, with a Phone, Email and Text box each. Every notify() kind now has a label and a group (a unit test checks this).
- Urgent kinds can't be fully switched off: `LOCKED_KINDS` (call-outs, site closed today, standby calls, cancelled shifts, running late) always go to the person's devices that have notifications on, ignore per-kind switches and the pause, and skip quiet hours and the daily email.
- Quiet hours hold phone notifications only. A non-urgent push during quiet hours goes into `notification_queue` with `not_before` set to when they end; the 5-minute cron sends it then. Email and texts are not held (texts are urgent only anyway).
- The daily email runs on the hourly cron at 7 AM org time and lists the last 24 hours' notifications that would have been separate emails. Its dedupe key (`digest:<user>:<day>`) keeps it to one a day.

## Snooze (EVE9)

- `snoozes` holds one row per person per item (Task, call-out, pickup, swap, time card, time off, overtime, suggestion, profile change). Snoozing hides the item from that person's lists and counts only; everyone else still sees it. The deadline of a Task is not moved, so tasks given to you can be snoozed too (the old Snooze button, which moved the deadline to tomorrow, is gone).
- Today's approval counts (and so the nav badges) leave snoozed items out in SQL (`notSnoozed()`); the Approvals, Tasks and Profile changes pages filter with the person's snooze list and show the snoozed ones in their own tab or list with Wake now.
- Every 5 minutes, snoozes that ran out are claimed and the person gets a `snooze_ended` notification, unless the item was decided or deleted meanwhile. Longest snooze: 31 days. Quick choices: later today (3 hours, or 8 AM tomorrow after 9 PM), tomorrow 8 AM, next Monday 8 AM, org time.

## What changed since I last looked (EVE3)

- `page_seen` stores each manager's last visit to Calendar, Coverage, Tasks, Open shifts and Approvals. Opening one of those pages calls `POST /api/follow-up/seen/:page`, which records the visit and returns other people's Activity Log entries since the visit before (capped at 14 days and 30 listed), with the ids to mark. The browser tab remembers the "since" for an hour, so a reload keeps the marks.
- The Activity Log is the only source: no new change tracking. Chiefs see only entries about Providers in their Divisions (via the Shift, request, pattern or time card), Tasks they can see on the Tasks page, and closures. Entries with no id (bulk edits) show to senior roles only.

## Feature usage (TRU2)

- The admin shell, the scribe portal and the client portal send one page view per person per page per day (`page_views`, primary key user + area + page + day; the browser also remembers it was sent). Rows older than 90 days are deleted nightly. No third-party analytics.
- System health > Feature usage (settings permission) shows, for the last 30 days, how many people in each role opened each page out of those active, and flags pages nobody opened. WS9 (Simplify the menu) uses it.

These page views, visits, snooze and notification-settings writes are personal bookkeeping and are left out of the Activity Log.
