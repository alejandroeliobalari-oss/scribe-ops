/**
 * Records every successful API write (POST, PUT, PATCH, DELETE) by a signed-in user in
 * the Activity Log, so nothing is missed when a route is added. A route can add detail
 * with setActivity(c, ...); otherwise the entry comes from ACTIONS below. Request bodies
 * are never stored: only the names of the fields an edit sent (docs/adr/0004).
 */
import type { Context, MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
import type { ActivityEntity } from "@scribe-ops/shared";
import type { AppEnv } from "../env";
import { actorOf, recordActivity } from "./record";

type Action = [action: string, entity: ActivityEntity, summary: string];

/** "METHOD /api/route-pattern" → what it means. Unknown routes are still logged, as "other". */
export const ACTIONS: Record<string, Action> = {
  // Support access (docs/adr/0071)
  "POST /api/support-access": ["support.grant", "settings", "Let Roster support look around"],
  "POST /api/support-access/end": ["support.end", "settings", "Ended Roster support's access"],
  // Round-three onboarding (docs/adr/0042)
  "POST /api/onboarding/new-hire": ["scribe.new_hire", "scribe", "Added a new hire"],
  "POST /api/onboarding/new-chief": ["team.new_chief", "settings", "Set up a new Chief Scribe"],
  "POST /api/onboarding/runs/:id/retry/:step": ["onboarding.retry", "other", "Retried an onboarding step"],
  "POST /api/onboarding/invites/send": ["scribe.portal_invite", "scribe", "Sent portal invites"],
  "POST /api/onboarding/scribes/:id/first-week": ["scribe.first_week", "scribe", "Started training steps"],
  "PUT /api/onboarding/scribes/:id/first-week": ["scribe.training_step", "scribe", "Ticked a training step"],
  // First-run setup (docs/adr/0072)
  "PUT /api/setup/steps/:step": ["setup.step", "settings", "Updated a setup step"],
  "PUT /api/setup/finished": ["setup.finish", "settings", "Finished setting up"],
  // Training steps (docs/adr/0057)
  "POST /api/training-steps": ["settings.training_path", "settings", "Added a training path"],
  "PATCH /api/training-steps/:id": ["settings.training_path", "settings", "Changed a training path"],
  "DELETE /api/training-steps/:id": ["settings.training_path", "settings", "Archived a training path"],
  "POST /api/training-steps/:id/publish": ["settings.training_steps", "settings", "Published training steps"],
  "PUT /api/portal/onboarding/first-week": ["portal.first_week", "scribe", "Ticked a first-week item"],
  "POST /api/portal/onboarding/installed": ["portal.installed", "scribe", "Put Roster on their phone"],
  "POST /api/portal/onboarding/details/confirm": ["portal.details_confirm", "scribe", "Confirmed their details"],
  // Ideas round three, WS2: everyday ease of use (docs/adr/0043)
  "POST /api/problem-reports": ["problem.report", "other", "Reported a problem"],
  "POST /api/help/ask": ["help.ask", "other", "Asked the help drawer a question"],
  // Senior Chief and leadership (round-three ideas WS7, docs/adr/0048)
  "PUT /api/leadership/goals": ["leadership.goal", "settings", "Set a division goal"],
  "DELETE /api/leadership/goals/:id": ["leadership.goal_delete", "settings", "Removed a division goal"],
  "POST /api/leadership/topics": ["leadership.topic", "other", "Added a check-in topic"],
  "POST /api/leadership/topics/:id/done": ["leadership.topic_done", "other", "Marked a check-in topic done"],
  "PUT /api/leadership/board/:providerId/regular": ["leadership.regular", "pattern", "Changed a provider's regular scribe"],
  "PUT /api/leadership/board/:providerId/backup": ["leadership.backup", "provider", "Changed a provider's backup scribe"],
  "PUT /api/leadership/day-summaries/mine": ["leadership.day_summary", "other", "Saved their end-of-day summary"],
  "POST /api/leadership/check-ins/:id/done": ["leadership.check_in", "scribe", "Did a new scribe check-in"],
  "POST /api/leadership/providers/:id/preference-summary": ["leadership.preference_summary", "provider", "Made a preference sheet summary"],
  "PUT /api/leadership/providers/:id/preference-summary": ["leadership.preference_summary_edit", "provider", "Edited a preference sheet summary"],
  "DELETE /api/leadership/providers/:id/preference-summary": ["leadership.preference_summary_delete", "provider", "Removed a preference sheet summary"],
  // Chief daily operations (round-three ideas WS6, docs/adr/0047)
  "PUT /api/chief-ops/settings": ["chief_ops.settings", "settings", "Changed office hours, the risk check or shift confirmations"],
  "PUT /api/chief-ops/on-call": ["chief_ops.on_call", "settings", "Changed the on-call rota"],
  "POST /api/chief-ops/on-call/repeat": ["chief_ops.on_call_repeat", "settings", "Repeated the on-call rota"],
  "PUT /api/chief-ops/backups": ["chief_ops.backup", "settings", "Changed a backup for days off"],
  "PUT /api/chief-ops/days-off": ["chief_ops.days_off", "settings", "Changed days off"],
  "POST /api/chief-ops/shifts/:id/call-list": ["chief_ops.call", "shift", "Noted a call about an open shift"],
  "POST /api/portal/chief-ops/confirmations": ["portal.confirm_shifts", "shift", "Confirmed their shifts"],
  "POST /api/portal/chief-ops/confirmations/all": ["portal.confirm_shifts", "shift", "Confirmed their shifts"],
  // Round two, workstream 7: AI, automation and manager messaging (docs/adr/0031)
  "PUT /api/ai/start-page": ["user.start_page", "settings", "Changed their start page"],
  "POST /api/ai/unusual/:id/dismiss": ["unusual.dismiss", "other", "Dismissed an unusual-pattern alert"],
  // Ideas round three, workstream 4: Senior Account Manager tools (docs/adr/0045)
  "PUT /api/client-success/clients/:id/dates": ["client.dates", "site", "Set a client's renewal and review dates"],
  "POST /api/client-success/clients/:id/concerns": ["client.concern_add", "site", "Logged a client concern"],
  "PATCH /api/client-success/clients/:id/concerns/:concernId": ["client.concern_update", "site", "Updated a client concern"],
  "DELETE /api/client-success/clients/:id/concerns/:concernId": ["client.concern_delete", "site", "Deleted a client concern"],
  "POST /api/client-success/clients/:id/meetings": ["client.meeting_add", "site", "Logged a client meeting"],
  "DELETE /api/client-success/clients/:id/meetings/:meetingId": ["client.meeting_delete", "site", "Deleted a client meeting note"],
  "POST /api/client-success/clients/:id/pipeline": ["client.pipeline_add", "site", "Added a provider to a client's pipeline"],
  "PATCH /api/client-success/clients/:id/pipeline/:entryId": ["client.pipeline_update", "site", "Moved a provider in a client's pipeline"],
  "DELETE /api/client-success/clients/:id/pipeline/:entryId": ["client.pipeline_delete", "site", "Removed a provider from a client's pipeline"],
  "POST /api/client-success/mine/concerns": ["client.concern_raise", "site", "A client raised a concern"],
  // Round two, workstream 6: providers, clients and reports (docs/adr/0030)
  "POST /api/client-reports/clients": ["client.create", "site", "Added a client"],
  "PATCH /api/client-reports/clients/:id": ["client.update", "site", "Edited a client"],
  "DELETE /api/client-reports/clients/:id": ["client.delete", "site", "Deleted a client"],
  "PUT /api/client-reports/commitments": ["commitment.set", "settings", "Set a coverage commitment"],
  "DELETE /api/client-reports/commitments/:id": ["commitment.delete", "settings", "Removed a coverage commitment"],
  "PUT /api/client-reports/site-checklists/:siteId": ["site.checklist", "site", "Updated a new site checklist"],
  "POST /api/client-reports/intros/:providerId/:scribeId": ["provider.intro", "provider", "Sent a scribe intro to a provider"],
  "POST /api/client-reports/reports/saved": ["report.save", "other", "Saved a report"],
  "PUT /api/client-reports/reports/saved/:id": ["report.update", "other", "Edited a saved report"],
  "DELETE /api/client-reports/reports/saved/:id": ["report.delete", "other", "Deleted a saved report"],
  "POST /api/client-reports/reports/saved/:id/live-sheet": ["report.live_sheet", "other", "Kept a report in a live Google Sheet"],
  "DELETE /api/client-reports/reports/saved/:id/live-sheet": ["report.live_sheet_off", "other", "Stopped a live Google Sheet report"],
  "POST /api/shifts": ["shift.create", "shift", "Added a shift"],
  "PATCH /api/shifts/:id": ["shift.update", "shift", "Edited a shift"],
  "DELETE /api/shifts/:id": ["shift.delete", "shift", "Deleted a shift"],
  "POST /api/patterns": ["pattern.create", "pattern", "Added a regular schedule"],
  "PATCH /api/patterns/:id": ["pattern.update", "pattern", "Edited a regular schedule"],
  "DELETE /api/patterns/:id": ["pattern.delete", "pattern", "Deleted a regular schedule"],
  "POST /api/patterns/generate": ["pattern.generate", "pattern", "Generated shifts from regular schedules"],
  "POST /api/calendar/closures": ["closure.create", "closure", "Added a holiday or closure"],
  "DELETE /api/calendar/closures/:id": ["closure.delete", "closure", "Removed a holiday or closure"],
  "PUT /api/calendar/publishing": ["schedule.draft_mode", "settings", "Changed draft schedules"],
  "POST /api/calendar/publish": ["schedule.publish", "shift", "Published the schedule"],
  "POST /api/calendar/bulk": ["shift.bulk", "shift", "Edited several shifts"],
  "POST /api/calendar/copy": ["shift.copy", "shift", "Copied shifts"],
  "POST /api/calendar/shifts/:id/split": ["shift.split", "shift", "Split a shift"],
  "POST /api/calendar/undo": ["shift.undo", "shift", "Undid a calendar change"],
  "POST /api/calendar/presets": ["preset.create", "settings", "Added a shift preset"],
  "DELETE /api/calendar/presets/:id": ["preset.delete", "settings", "Deleted a shift preset"],
  "PUT /api/calendar/travel": ["schedule.travel", "settings", "Changed travel time between sites"],
  "POST /api/sites": ["site.create", "site", "Added a site"],
  "PATCH /api/sites/:id": ["site.update", "site", "Edited a site"],
  "DELETE /api/sites/:id": ["site.delete", "site", "Deleted a site"],
  "POST /api/directory/scribes": ["scribe.create", "scribe", "Added a scribe"],
  "PATCH /api/directory/scribes/:id": ["scribe.update", "scribe", "Edited a scribe"],
  "PUT /api/directory/scribes/:id/trainings": ["scribe.trainings", "scribe", "Updated a scribe's site training"],
  "POST /api/scribe-profiles/change-requests": ["scribe.change_request", "scribe", "Asked to change a scribe in another division"],
  "POST /api/scribe-profiles/change-requests/:id/approve": ["scribe.change_approve", "scribe", "Approved a scribe change request"],
  "POST /api/scribe-profiles/change-requests/:id/decline": ["scribe.change_decline", "scribe", "Declined a scribe change request"],
  "DELETE /api/scribe-profiles/change-requests/:id": ["scribe.change_withdraw", "scribe", "Withdrew a scribe change request"],
  "POST /api/directory/providers": ["provider.create", "provider", "Added a provider"],
  "PATCH /api/directory/providers/:id": ["provider.update", "provider", "Edited a provider"],
  "DELETE /api/directory/providers/:id": ["provider.delete", "provider", "Deleted a provider"],
  "POST /api/documents/providers/:providerId": ["document.upload", "provider", "Uploaded a preference document"],
  "DELETE /api/documents/:id": ["document.delete", "document", "Deleted a preference document"],
  "PATCH /api/open-shifts/:id/fill-mode": ["open_shift.fill_mode", "open_shift", "Changed how an open shift is filled"],
  "POST /api/open-shifts/requests/:id/approve": ["shift_request.approve", "shift_request", "Approved a pickup request"],
  "POST /api/open-shifts/requests/:id/deny": ["shift_request.deny", "shift_request", "Denied a pickup request"],
  "POST /api/open-shifts/drops/:id/approve": ["drop_request.approve", "drop_request", "Approved a time-off request"],
  "POST /api/open-shifts/drops/:id/deny": ["drop_request.deny", "drop_request", "Denied a time-off request"],
  "POST /api/open-shifts/announcements": ["open_shift.announce", "open_shift", "Announced open shifts"],
  "PUT /api/email/settings": ["email.settings", "settings", "Changed email settings"],
  "DELETE /api/email/google": ["email.disconnect", "settings", "Disconnected Google"],
  "POST /api/email/templates": ["template.create", "email_template", "Added an email template"],
  "PATCH /api/email/templates/:id": ["template.update", "email_template", "Edited an email template"],
  "POST /api/email/templates/:id/duplicate": ["template.duplicate", "email_template", "Duplicated an email template"],
  "POST /api/email/templates/:id/reset": ["template.reset", "email_template", "Reset an email template"],
  "DELETE /api/email/templates/:id": ["template.delete", "email_template", "Deleted an email template"],
  "POST /api/email/send": ["email.send", "email", "Sent an email"],
  "POST /api/email/outbox/:id/opened": ["email.opened", "email", "Opened an email in Gmail to send"],
  "POST /api/email/outbox/:id/dismiss": ["email.dismiss", "email", "Dismissed an unsent email"],
  "POST /api/email/outbox/:id/retry": ["email.retry", "email", "Retried an email"],
  "POST /api/booking": ["meeting.invite", "intro_meeting", "Sent an intro meeting invite"],
  "POST /api/booking/:id/cancel": ["meeting.cancel", "intro_meeting", "Cancelled an intro meeting"],
  "POST /api/booking/:id/done": ["meeting.done", "intro_meeting", "Marked an intro meeting done"],
  "POST /api/tasks": ["task.create", "task", "Added a task"],
  "PATCH /api/tasks/:id": ["task.update", "task", "Updated a task"],
  "DELETE /api/tasks/:id": ["task.delete", "task", "Deleted a task"],
  "POST /api/whatsapp/tasks": ["task.from_whatsapp", "task", "Added tasks from a WhatsApp message"],
  "POST /api/tasks/change-requests": ["task.change_request", "task", "Suggested a change to a site, provider or scribe"],
  "POST /api/team/divisions": ["team.division_create", "settings", "Added a division"],
  "PATCH /api/team/divisions/:id": ["team.division_update", "settings", "Renamed a division"],
  "DELETE /api/team/divisions/:id": ["team.division_delete", "settings", "Deleted a division"],
  "POST /api/team/members": ["team.member_add", "settings", "Added a manager"],
  "PATCH /api/team/members/:id": ["team.member_update", "settings", "Changed a manager's role or divisions"],
  "DELETE /api/team/members/:id": ["team.member_remove", "settings", "Removed a manager"],
  "POST /api/assistant/suggestions/:id/approve": ["suggestion.approve", "suggestion", "Approved an AI suggestion"],
  "POST /api/assistant/suggestions/:id/reject": ["suggestion.reject", "suggestion", "Rejected an AI suggestion"],
  "POST /api/assistant/inbox/run": ["assistant.inbox", "suggestion", "Checked the inbox for suggestions"],
  "PUT /api/assistant/settings": ["assistant.settings", "settings", "Changed assistant settings"],
  "POST /api/assistant/lda-requests/send": ["lda.send", "scribe", "Sent last-day-available requests"],
  "POST /api/assistant/lda-requests/:scribeId/mark-sent": ["lda.mark_sent", "scribe", "Marked a last-day-available request sent"],
  "POST /api/sheets/sources": ["sheet.create", "sheet_source", "Added a Google Sheet source"],
  "PATCH /api/sheets/sources/:id": ["sheet.update", "sheet_source", "Edited a Google Sheet source"],
  "DELETE /api/sheets/sources/:id": ["sheet.delete", "sheet_source", "Removed a Google Sheet source"],
  "POST /api/sheets/check": ["sheet.check", "sheet_source", "Checked Google Sheets for changes"],
  "POST /api/sheets/apply": ["sheet.apply", "sheet_source", "Applied changes from Google Sheets"],
  "PUT /api/schedule/settings": ["schedule.settings", "settings", "Changed overtime limits"],
  "POST /api/time-off/:id/deny": ["time_off.deny", "time_off", "Denied a time off request"],
  // Coverage (workstream 4)
  "POST /api/coverage/shifts/:id/standby": ["coverage.standby_ask", "open_shift", "Asked standby scribes to take a shift"],
  "POST /api/coverage/drafts": ["coverage.draft", "open_shift", "Drafted a week of assignments"],
  "POST /api/coverage/drafts/decide": ["coverage.draft_decide", "shift", "Decided drafted assignments"],
  "POST /api/coverage/swaps/:id/approve": ["coverage.swap_approve", "shift", "Approved a shift swap"],
  "POST /api/coverage/swaps/:id/deny": ["coverage.swap_deny", "shift", "Denied a shift swap"],
  "POST /api/coverage/call-outs/:id/approve": ["coverage.call_out_approve", "shift", "Approved a call-out"],
  "POST /api/coverage/call-outs/:id/deny": ["coverage.call_out_deny", "shift", "Denied a call-out"],
  "PUT /api/coverage/pairings/:providerId": ["coverage.pairing", "provider", "Changed a provider's scribe preferences"],
  "PUT /api/coverage/settings": ["coverage.settings", "settings", "Changed coverage settings"],
  "POST /api/portal/coverage/call-out/:shiftId": ["portal.call_out", "shift", "Called out of a shift"],
  "POST /api/portal/coverage/call-outs/:id/attest": ["portal.call_out_attest", "shift", "Confirmed they told their chief and provider about a call-out"],
  "DELETE /api/portal/coverage/call-outs/:id": ["portal.call_out_withdraw", "shift", "Withdrew a call-out"],
  "PUT /api/portal/coverage/standby": ["portal.standby", "scribe", "Changed their standby days"],
  "POST /api/portal/coverage/swaps": ["portal.swap", "shift", "Asked to swap shifts"],
  "POST /api/portal/coverage/swaps/:id/accept": ["portal.swap_accept", "shift", "Agreed to a shift swap"],
  "POST /api/portal/coverage/swaps/:id/decline": ["portal.swap_decline", "shift", "Declined a shift swap"],
  "DELETE /api/portal/coverage/swaps/:id": ["portal.swap_withdraw", "shift", "Withdrew a shift swap"],
  // Scribe portal
  "POST /api/portal/pickups/:id/request": ["portal.pickup.request", "shift", "Asked to pick up a shift"],
  "POST /api/portal/pickups/:id/claim": ["portal.pickup.claim", "shift", "Picked up a shift"],
  "DELETE /api/portal/requests/:id": ["portal.request.withdraw", "shift_request", "Withdrew a pickup request"],
  "POST /api/portal/shifts/:id/post": ["portal.shift.post", "shift", "Posted their shift for pickup"],
  "DELETE /api/portal/shifts/:id/post": ["portal.shift.unpost", "shift", "Took their shift back off the board"],
  "POST /api/portal/time-off": ["portal.time_off.request", "time_off", "Asked for time off"],
  "DELETE /api/portal/time-off/:id": ["portal.time_off.withdraw", "time_off", "Withdrew a time off request"],
  // Admin tools (workstream 8)
  "POST /api/admin-tools/rules": ["admin.rule_add", "settings", "Added an automation rule"],
  "PATCH /api/admin-tools/rules/:id": ["admin.rule_toggle", "settings", "Turned an automation rule on or off"],
  "DELETE /api/admin-tools/rules/:id": ["admin.rule_remove", "settings", "Removed an automation rule"],
  // Task rules (docs/adr/0037)
  "POST /api/task-rules": ["task_rule.add", "settings", "Added a task rule"],
  "PATCH /api/task-rules/:id": ["task_rule.edit", "settings", "Changed a task rule"],
  "DELETE /api/task-rules/:id": ["task_rule.delete", "settings", "Deleted a task rule"],
  "DELETE /api/task-rules/google": ["task_rule.inbox_disconnect", "settings", "Disconnected their Gmail from task rules"],
  "PUT /api/task-rules/ai-watch": ["task_rule.ai_watch", "settings", "Turned AI watching their inbox on or off"],
  "POST /api/task-rules/reorder": ["task_rule.reorder", "settings", "Reordered their task rules"],
  "POST /api/admin-tools/command": ["assistant.command", "suggestion", "Used the command bar"],
  "POST /api/admin-tools/view-as/:userId": ["admin.view_as", "session", "Started viewing as someone else"],
  "POST /api/admin-tools/delegations": ["admin.cover_add", "settings", "Set cover while away"],
  "DELETE /api/admin-tools/delegations/:id": ["admin.cover_remove", "settings", "Removed cover while away"],
  "PUT /api/admin-tools/division-settings/:divisionId": ["admin.division_settings", "settings", "Changed a division's settings"],
  "POST /api/admin-tools/deleted/:id/restore": ["admin.restore", "other", "Restored a deleted record"],
  "PUT /api/metrics/report-settings": ["reports.settings", "settings", "Changed report emails"],
  // Notifications and messaging (workstream 6)
  "PUT /api/notifications/prefs": ["notifications.prefs", "settings", "Changed their notification settings"],
  "POST /api/notifications/push/subscribe": ["notifications.push_on", "settings", "Turned on notifications on a device"],
  "POST /api/notifications/push/unsubscribe": ["notifications.push_off", "settings", "Turned off notifications on a device"],
  "POST /api/notifications/push/test": ["notifications.test", "settings", "Sent themselves a test notification"],
  "PUT /api/messages/settings": ["messaging.settings", "settings", "Changed notification and messaging settings"],
  "POST /api/messages/clinic-contacts": ["clinic_contact.create", "site", "Added a clinic contact"],
  "PATCH /api/messages/clinic-contacts/:id": ["clinic_contact.update", "site", "Edited a clinic contact"],
  "DELETE /api/messages/clinic-contacts/:id": ["clinic_contact.delete", "site", "Removed a clinic contact"],
  "POST /api/messages/segments/send": ["message.segment", "message", "Emailed a group of scribes"],
  "POST /api/messages/notices": ["notice.create", "message", "Sent a notice"],
  "POST /api/messages/notices/:id/remind": ["notice.remind", "message", "Reminded scribes to acknowledge a notice"],
  "POST /api/messages/notices/:id/archive": ["notice.archive", "message", "Archived a notice"],
  "POST /api/messages/reminders": ["announcement.reminder", "open_shift", "Set a reminder to send an Announcement"],
  "DELETE /api/messages/reminders/:id": ["announcement.reminder_delete", "open_shift", "Cancelled an Announcement reminder"],
  "POST /api/notices/:id/ack": ["notice.ack", "message", "Acknowledged a notice"],
  "POST /api/shift-comments/:shiftId": ["shift.comment", "shift", "Commented on a shift"],
  "DELETE /api/shift-comments/comment/:id": ["shift.comment_delete", "shift", "Deleted a shift comment"],
  "PATCH /api/portal/profile": ["portal.profile.update", "scribe", "Updated their phone or personal email"],
  "PUT /api/portal/preferences": ["portal.preferences.update", "scribe", "Updated their preferred days, sites and hours"],
  "POST /api/portal/calendar-feed": ["portal.calendar_feed.reset", "scribe", "Turned on or reset their calendar link"],
  "DELETE /api/portal/calendar-feed": ["portal.calendar_feed.off", "scribe", "Turned off their calendar link"],
  "POST /api/portal/unavailability": ["portal.unavailability.add", "scribe", "Added a weekly unavailable time"],
  "DELETE /api/portal/unavailability/:id": ["portal.unavailability.delete", "scribe", "Removed a weekly unavailable time"],
  "POST /api/time-off/blackouts": ["time_off.blackout_add", "time_off", "Added blackout dates"],
  "DELETE /api/time-off/blackouts/:id": ["time_off.blackout_delete", "time_off", "Removed blackout dates"],
  "PUT /api/time-off/rules": ["time_off.rules", "settings", "Changed the time off rules"],
  "POST /api/portal/time-cards": ["portal.time_card.request", "time_card", "Sent a time card correction"],
  "DELETE /api/portal/time-cards/:id": ["portal.time_card.withdraw", "time_card", "Withdrew a time card correction"],
  "POST /api/time-cards/:id/approve": ["time_card.approve", "time_card", "Approved a time card correction"],
  "POST /api/time-cards/:id/deny": ["time_card.deny", "time_card", "Denied a time card correction"],
  "PUT /api/time-cards/settings": ["time_card.settings", "settings", "Changed time card reminders"],
  "POST /api/kudos": ["kudos.send", "scribe", "Thanked a scribe"],
  // Workstream 7: attendance, people and provider tools (docs/adr/0019).
  "PUT /api/attendance/settings": ["attendance.settings", "settings", "Changed the clock-in rules"],
  "POST /api/attendance/time-codes": ["attendance.time_code_add", "settings", "Added a clock-in type"],
  "PATCH /api/attendance/time-codes/:id": ["attendance.time_code_edit", "settings", "Edited a clock-in type"],
  "DELETE /api/attendance/time-codes/:id": ["attendance.time_code_delete", "settings", "Removed a clock-in type"],
  "PUT /api/attendance/sites/:id/location": ["site.location", "site", "Set a site's location"],
  "POST /api/attendance/shifts/:id/mark": ["attendance.mark", "shift", "Marked attendance"],
  "POST /api/attendance/free/:id/review": ["attendance.free_review", "scribe", "Reviewed a clock-in with no shift"],
  "POST /api/attendance/overtime/:id/:decision{approve|deny}": ["attendance.overtime", "shift", "Decided an overtime approval"],
  "POST /api/portal/clock/shifts/:id/:dir{in|out}": ["attendance.clock", "shift", "Clocked in or out"],
  "POST /api/portal/clock/shifts/:id/undo": ["attendance.clock_undo", "shift", "Took back a clock-in"],
  "POST /api/portal/clock/free/in": ["attendance.free_in", "scribe", "Clocked in with no shift"],
  // Workstream 4, round two: time off, attendance and payroll (docs/adr/0028).
  "PUT /api/payroll/policy": ["attendance.policy", "settings", "Changed the attendance rules (early clock-ins, clock-out nudge, points)"],
  "POST /api/payroll/holidays": ["attendance.holiday_add", "settings", "Added a pay holiday"],
  "POST /api/payroll/holidays/us": ["attendance.holiday_add", "settings", "Added the US holidays"],
  "DELETE /api/payroll/holidays/:id": ["attendance.holiday_delete", "settings", "Removed a pay holiday"],
  "POST /api/payroll/close/sign": ["attendance.close_sign", "settings", "Signed off the pay period checklist"],
  "PUT /api/time-off/planning": ["time_off.planning", "settings", "Changed time off reminders and leave steps"],
  "POST /api/time-off/:id/leave": ["time_off.leave_decision", "time_off", "Recorded Workday's leave decision"],
  "POST /api/portal/clock/free/:id/out": ["attendance.free_out", "scribe", "Clocked out with no shift"],
  "PATCH /api/people/scribes/:id": ["scribe.people", "scribe", "Edited a scribe's employee details"],
  "PUT /api/people/scribes/:id/probation": ["scribe.probation", "scribe", "Set a probation review"],
  "PUT /api/people/scribes/:id/onboarding": ["scribe.onboarding", "scribe", "Moved a scribe's onboarding"],
  "PUT /api/people/scribes/:id/requirements": ["scribe.requirement", "scribe", "Updated a scribe requirement"],
  "POST /api/people/scribes/:id/notes": ["scribe.note_add", "scribe", "Added a manager note"],
  "DELETE /api/people/notes/:id": ["scribe.note_delete", "scribe", "Deleted a manager note"],
  "POST /api/people/requirement-types": ["requirement_type.add", "settings", "Added a requirement"],
  "PATCH /api/people/requirement-types/:id": ["requirement_type.edit", "settings", "Edited a requirement"],
  "DELETE /api/people/requirement-types/:id": ["requirement_type.delete", "settings", "Removed a requirement"],
  "POST /api/credentials/submissions/:id/approve": ["credential.approve", "scribe", "Approved a scribe's credential"],
  "POST /api/credentials/submissions/:id/deny": ["credential.deny", "scribe", "Declined a scribe's credential"],
  "POST /api/portal/credentials": ["credential.submit", "scribe", "Added a credential for approval"],
  "DELETE /api/portal/credentials/submissions/:id": ["credential.withdraw", "scribe", "Took back a credential"],
  "PUT /api/people/offboarding/:scribeId/:key": ["scribe.offboarding", "scribe", "Updated an offboarding step"],
  "POST /api/people/training": ["training.plan", "shift", "Planned training shifts"],
  "DELETE /api/people/training/:shiftId": ["training.remove", "shift", "Removed a training shift"],
  "PUT /api/provider-tools/:providerId/onboarding": ["provider.onboarding", "provider", "Updated a provider's onboarding"],
  "PUT /api/provider-tools/:providerId/skills": ["provider.skills", "provider", "Set a provider's needed skills"],
  "POST /api/provider-tools/:providerId/share-link": ["provider.share_link", "provider", "Made a provider schedule link"],
  "DELETE /api/provider-tools/:providerId/share-link": ["provider.share_link_off", "provider", "Turned off a provider schedule link"],
  "POST /api/provider-tools/:providerId/pulse": ["provider.pulse", "provider", "Sent a provider pulse"],
};

/** Writes that are bookkeeping, not changes worth logging. */
const SKIP = new Set([
  // The monthly pulse is anonymous (docs/adr/0027): never log who answered, or when.
  "POST /api/portal/hub/pulse",
  // Ask Roster only reads (round two, workstream 7).
  "POST /api/ai/ask",
  // Running a report only reads (round two, workstream 6).
  "POST /api/client-reports/reports/run",
  "POST /api/client-reports/reports/saved/:id/run",
  "POST /api/client-reports/reports/saved/:id/live-sheet/refresh",
  "POST /api/notifications/read",
  "POST /api/notifications/:id/read",
  "POST /api/email/preview",
  "POST /api/patterns/preview",
  "POST /api/calendar/closures/preview",
  "POST /api/calendar/views",
  "DELETE /api/calendar/views/:id",
  "POST /api/import/preview",
  "POST /api/notifications/:id/handled",
  // Notifications and follow-up (docs/adr/0044): personal bookkeeping, not changes to the schedule.
  "POST /api/follow-up/seen/:page",
  "POST /api/follow-up/usage/view",
  "PUT /api/follow-up/snoozes",
  "DELETE /api/follow-up/snoozes/:type/:id",
  "PUT /api/notifications/prefs",
  // Drafts only; nothing changes.
  "POST /api/messages/segments/preview",
  "POST /api/whatsapp/tasks/:id/reply",
  "POST /api/whatsapp/translate",
  // Chat (docs/adr/0024): messages, reads and mutes are conversation, not changes. Channel
  // changes, pins and removals are logged (routes/chat.ts names them).
  ...["/api/chat", "/api/portal/chat"].flatMap((p) => [`POST ${p}/channels/:id/messages`, `POST ${p}/channels/:id/read`, `PUT ${p}/channels/:id/mute`, `POST ${p}/direct`]),
]);

const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export interface ActivityOverride {
  summary?: string;
  entityType?: ActivityEntity;
  entityId?: string | null;
  subject?: string | null;
}

/** Lets a route make its Activity Log entry more specific (e.g. name the new entity's id). */
export function setActivity(c: Context<AppEnv>, o: ActivityOverride): void {
  c.set("activity", { ...(c.get("activity") ?? {}), ...o });
}

/** The value of the first ":param" in a route pattern, read from the request path. */
export function firstParam(pattern: string, path: string): string | null {
  const ps = pattern.split("/");
  const xs = path.split("/");
  for (let i = 0; i < ps.length; i++) if (ps[i]?.startsWith(":")) return xs[i] ? decodeURIComponent(xs[i]!) : null;
  return null;
}

export const activityMiddleware = (): MiddlewareHandler<AppEnv> => async (c, next) => {
  if (!WRITE.has(c.req.method)) return next();
  // Read the field names before the route consumes the body.
  let fields: string[] = [];
  if (c.req.header("content-type")?.includes("application/json")) {
    try {
      const body = await c.req.raw.clone().json();
      if (body && typeof body === "object" && !Array.isArray(body)) fields = Object.keys(body).slice(0, 20);
    } catch {
      /* not JSON */
    }
  }
  await next();
  const user = c.get("user");
  if (!user || c.res.status >= 400) return;
  const pattern = routePath(c, -1);
  const key = `${c.req.method} ${pattern}`;
  if (SKIP.has(key)) return;
  const [action, entityType, summary] = ACTIONS[key] ?? [`${c.req.method.toLowerCase()} ${pattern}`, "other" as const, `${c.req.method} ${pattern}`];
  const o = c.get("activity") ?? {};
  const entry = {
    orgId: user.orgId,
    actor: actorOf(user),
    action,
    entityType: o.entityType ?? entityType,
    entityId: o.entityId !== undefined ? o.entityId : firstParam(pattern, c.req.path),
    summary: o.summary ?? summary,
    ...(o.subject !== undefined ? { subject: o.subject } : {}),
    fields: c.req.method === "PATCH" || c.req.method === "PUT" ? fields : [],
  };
  c.executionCtx.waitUntil(recordActivity(c.env, entry));
};
