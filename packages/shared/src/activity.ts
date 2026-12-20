/**
 * Activity Log, Notifications and Shift Warnings (GLOSSARY.md).
 * Pure code shared by web, api and the future phone apps.
 */
import { z } from "zod";
import { addDays, weekdayOf, zonedParts } from "./schedule";
import { describeUnavailable, needsFit, unavailableFor, type ScribeTraits, type ShiftNeeds, type WeeklyUnavailable } from "./portal";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ---------------------------------------------------------------------------
// Activity Log: one row for every change anyone (or anything) makes.

export const ACTIVITY_ENTITIES = [
  "shift",
  "open_shift",
  "shift_request",
  "drop_request",
  "pattern",
  "site",
  "provider",
  "scribe",
  "document",
  "email",
  "email_template",
  "task",
  "suggestion",
  "intro_meeting",
  "sheet_source",
  "time_off",
  "time_card",
  "closure",
  "settings",
  "session",
  /** Notices, Segment Messages, Shift Comments, Clinic Contacts, notification settings (workstream 6). */
  "message",
  "other",
] as const;
export const ActivityEntity = z.enum(ACTIVITY_ENTITIES);
export type ActivityEntity = z.infer<typeof ActivityEntity>;

export const ACTIVITY_ENTITY_LABEL: Record<ActivityEntity, string> = {
  shift: "Shifts",
  open_shift: "Open shifts",
  shift_request: "Pickup requests",
  drop_request: "Time off and drops",
  pattern: "Regular schedules",
  site: "Sites",
  provider: "Providers",
  scribe: "Scribes",
  document: "Documents",
  email: "Emails",
  email_template: "Email templates",
  task: "Tasks",
  suggestion: "AI suggestions",
  intro_meeting: "Intro meetings",
  sheet_source: "Google Sheets",
  time_off: "Time off requests",
  time_card: "Time card corrections",
  closure: "Holidays and closures",
  settings: "Settings",
  session: "Sign-ins",
  message: "Messages and notices",
  other: "Other",
};

export const ActorType = z.enum(["admin", "scribe", "system", "public"]);
export type ActorType = z.infer<typeof ActorType>;

export const ActivityView = z.object({
  id,
  at: z.string(),
  actorType: ActorType,
  actorName: z.string(),
  action: z.string(),
  entityType: ActivityEntity,
  entityId: z.string().nullable(),
  summary: z.string(),
  /** What it was about, e.g. "Dr. Lee · Mon Dec 18 · Sam Rivera". */
  subject: z.string().nullable(),
  /** Names of the fields an edit changed (never their values, docs/adr/0004). */
  fields: z.array(z.string()),
});
export type ActivityView = z.infer<typeof ActivityView>;

export const ActivityQuery = z.object({
  entityType: ActivityEntity.optional(),
  entityId: z.string().optional(),
  actorType: ActorType.optional(),
  q: z.string().trim().max(100).optional(),
  /** Paging: entries strictly older than this timestamp. */
  before: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type ActivityQuery = z.infer<typeof ActivityQuery>;

export const ActivityPage = z.object({ entries: z.array(ActivityView), nextBefore: z.string().nullable() });
export type ActivityPage = z.infer<typeof ActivityPage>;

// ---------------------------------------------------------------------------
// Notifications: in-app, per user, shown under the bell.

export const NOTIFICATION_KINDS = [
  // To Admins
  "pickup_requested",
  "shift_claimed",
  "shift_posted",
  "time_off_requested",
  /** A Scribe called out for today or tomorrow; the Chief Scribe helps cover (OFF2). */
  "call_out",
  /** Advance time off was approved and this Chief Scribe now finds coverage. */
  "coverage_needed",
  "suggestions_ready",
  /** A Chief Scribe sent a Change Request (docs/adr/0011); to senior roles. */
  "change_requested",
  /** A Scribe Change Request (docs/adr/0023): to the Chief Scribes of the Scribe's Divisions; decided: to the requester. */
  "scribe_change_requested",
  "scribe_change_decided",
  "meeting_booked",
  "overtime_warning",
  /** Something failed in Roster (error monitoring, docs/adr/0016); to senior roles. */
  "system_alert",
  /** A regular schedule ends soon (workstream 3). */
  "pattern_ending",
  // Coverage, workstream 4 (docs/adr/0015)
  /** Escalation ladder: an Open Shift still needs a scribe. To managers. */
  "coverage_alert",
  /** A Shift Swap needs a manager's approval. */
  "swap_requested",
  /** To the Scribe: the chief hasn't answered; confirm you told them and the Provider. */
  "call_out_prompt",
  /** To the Scribe: the chief approved or denied the call-out. */
  "call_out_decided",
  /** A Scribe sent a Time Card Correction (docs/adr/0018); to the Shift's managers. */
  "time_card_correction",
  // To Scribes
  "shift_added",
  "shift_removed",
  "request_denied",
  "time_off_denied",
  "time_off_approved",
  /** A manager approved or denied my Time Card Correction. */
  "time_card_decided",
  /** Pay period cutoff is near: send any time card corrections. */
  "time_card_reminder",
  "open_shift",
  /** A thank-you from a manager (POR11). */
  "kudos",
  /** A colleague's thank-you (SCR5, docs/adr/0049). */
  "shout_out",
  /** Draft Shifts were published (docs/adr/0013). */
  "schedule_published",
  /** A Shift was cancelled for a holiday, Site closure or Provider out of office. */
  "shift_cancelled",
  // Notifications and messaging (workstream 6)
  /** Someone wrote on a Shift's comment thread. */
  "shift_comment",
  /** A Notice from the managers; may need the Scribe to acknowledge it. */
  "notice",
  /** Send-later reminder: time to send an Announcement. */
  "announcement_reminder",
  /** An email bounced or failed (e.g. a typo in a personal email). */
  "email_problem",
  /** Another Scribe asked to swap Shifts, or a swap was decided. */
  "swap",
  /** A manager asked standby Scribes to take a Shift. */
  "standby_call",
  // Attendance, people and providers (workstream 7, docs/adr/0019)
  /** A Scribe hasn't clocked in to a Shift that started. To the Shift's managers. */
  "missing_clock_in",
  /** A badge, training or screening expires soon or has expired. To the Scribe and senior roles. */
  "requirement_expiring",
  /** A worker added a credential in the portal; it waits for approval (docs/adr/0058). To senior roles and their chiefs. */
  "credential_submitted",
  /** To the worker: their credential was approved or declined. */
  "credential_decided",
  /** A probation review date has come. To senior roles. */
  "probation_review",
  /** Onboarding: a Scribe is stalled in a stage, or a Last Day Available started offboarding. */
  "people_followup",
  // People, training and quality (workstream 5 round two, docs/adr/0029)
  /** To a trainer: sign off a Training Shift that just ended. */
  "training_signoff",
  // Reports, AI and admin tools (workstream 8)
  /** An automation rule a manager set up (docs/adr/0022). */
  "automation_rule",
  /** One of your own Task rules added a task (docs/adr/0037). To the rule's owner. */
  "task_rule",
  // Open shifts and coverage, round two (workstream 2, docs/adr/0026)
  /** A Scribe said they're running late. To the Shift's managers. */
  "running_late",
  /** A Site closed for today (Site Emergency). To affected Scribes. */
  "site_emergency",
  /** A Shift a Scribe was waitlisted for opened again: they get the first chance. */
  "waitlist_offer",
  // Scheduling and calendar, round two (workstream 1, docs/adr/0025)
  /** To a Scribe: what changed on their schedule since the last publish (SCH2). */
  "schedule_changed",
  /** To a regular Scribe: their Provider's last day is coming (PRO5). */
  "provider_ending",
  // Providers, clients and reports (round two, workstream 6, docs/adr/0030)
  /** A coverage commitment is tracking below its target this month. To managers. */
  "coverage_commitment",
  /** A new Site's first shift is close and its checklist isn't done. To senior roles. */
  "site_checklist",
  // Time off, attendance and payroll, round two (workstream 4, docs/adr/0028)
  /** To Scribes: ask now and time off around a busy date is approved at once (OFF3). */
  "time_off_reminder",
  /** A Scribe sent a Leave of Absence notice; to the managers of their Shifts (OFF4). */
  "leave_requested",
  /** To the Scribe: still clocked in after the Shift ended (TIM2). */
  "clock_out_missing",
  /** To a chief: the pay period closes soon and items are waiting (TIM3). */
  "pay_period_close",
  /** A Scribe reached the attendance points alert level (TIM5). */
  "attendance_points",
  // Chat (docs/adr/0024)
  /** New chat messages: one alert per channel until the person opens it. */
  "chat_message",
  // Admin and reliability (round two, workstream 8, docs/adr/0032); to senior roles
  /** A background job missed its run (job heartbeat). */
  "job_missed",
  /** Usage passed 80% of a free-plan daily cap. */
  "usage_warning",
  /** A new quarter's access review is due. */
  "access_review_due",
  // Scribe portal, round two (workstream 3, docs/adr/0027)
  /** To Scribes: this month's one-question pulse is open (POR7). */
  "pulse",
  /** To a leaving Scribe: three questions before their last day (POR8). */
  "exit_survey",
  /** A Scribe sent feedback from the portal; it became a Task (POR6). To senior roles. */
  "portal_feedback",
  /** A Scribe flagged a problem at check-out (SCR3, docs/adr/0049). To the Shift's managers. */
  "check_out_issue",
  // AI, automation and manager messaging (round two, workstream 7, docs/adr/0031)
  /** Requests waiting over 48 hours: to their owner, then senior roles (AI1). */
  "stale_requests",
  /** An open Task passed 24 hours: to its owner, once (packages/shared/src/task-age.ts). */
  "task_age",
  /** A senior role assigned a Task to this manager. */
  "task_assigned",
  /** A Task's deadline is near (2 hours before, or 8 AM on the day) or just passed. */
  "task_deadline",
  /** The person a Task was given to moved its deadline, with a reason; to whoever assigned it. */
  "task_deadline_moved",
  /** Call-out rate or lateness jumped at a Site or for a Scribe (AI4). */
  "unusual_pattern",
  /** Someone @mentioned this manager in a Shift Comment, Task or Chat (COM5). */
  "mention",
  // Senior Account Manager tools (ideas round three, workstream 4, docs/adr/0045)
  /** A client concern is overdue, or a contract renewal or business review date is coming. To its owner or the account manager. */
  "client_followup",
  // Chief daily operations (round-three ideas WS6, docs/adr/0047)
  /** 3 pm: tomorrow's shifts with risks (open, not confirmed, new scribe...). To each Chief Scribe (CHF2). */
  "tomorrow_risks",
  /** Confirm your shifts for the coming days (SEC3). To the Scribe. */
  "confirm_shifts",
  // Senior Chief and leadership tools (round-three ideas WS7, docs/adr/0048)
  /** End of day: a chief's summary draft is ready, or a chief sent one to the Senior Chief (SEN4). */
  "day_summary",
  // Notifications and follow-up, ideas round three (WS3, docs/adr/0044)
  /** A Task, approval or change request this manager snoozed is back (EVE9). */
  "snooze_ended",
] as const;
export const NotificationKind = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof NotificationKind>;

/**
 * A one-tap action on a notification (in the bell and on the phone's push notification),
 * which calls an existing API endpoint, e.g. approving a pickup request.
 */
export const NotificationAction = z.object({
  action: z.enum(["approve", "deny"]),
  title: z.string().max(20),
  /** POST endpoint under /api, e.g. "/api/open-shifts/requests/srq_1/approve". */
  path: z.string().regex(/^\/api\/[A-Za-z0-9_/-]+$/),
});
export type NotificationAction = z.infer<typeof NotificationAction>;

export const NotificationView = z.object({
  id,
  kind: NotificationKind,
  title: z.string(),
  body: z.string().nullable(),
  /** In-app path to open, e.g. "/open-shifts". */
  link: z.string().nullable(),
  readAt: z.string().nullable(),
  createdAt: z.string(),
  /** One-tap actions; only while the thing they act on is still pending. */
  actions: z.array(NotificationAction).optional(),
  urgent: z.boolean().optional(),
});
export type NotificationView = z.infer<typeof NotificationView>;

export const NotificationList = z.object({ unread: z.number(), items: z.array(NotificationView) });
export type NotificationList = z.infer<typeof NotificationList>;

// ---------------------------------------------------------------------------
// Schedule settings and Shift Warnings (conflicts and overtime).

export const ScheduleSettings = z.object({
  /** Warn when a Scribe's hours in a Sunday-to-Saturday week would go over this. */
  weeklyHoursLimit: z.number().min(1).max(168),
  /** Warn when one day's hours would go over this; null = no daily limit. */
  dailyHoursLimit: z.number().min(1).max(24).nullable(),
});
export type ScheduleSettings = z.infer<typeof ScheduleSettings>;
export const DEFAULT_SCHEDULE_SETTINGS: ScheduleSettings = { weeklyHoursLimit: 40, dailyHoursLimit: null };

export const ShiftWarningKind = z.enum(["conflict", "time_off", "after_last_day", "overtime_week", "overtime_day", "travel", "closed", "unavailable", "needs", "rule_warn", "rule_block"]);
export type ShiftWarningKind = z.infer<typeof ShiftWarningKind>;
export const ShiftWarning = z.object({ kind: ShiftWarningKind, message: z.string() });
export type ShiftWarning = z.infer<typeof ShiftWarning>;

/** Conflicts block a pickup; the rest only warn. Shift rules (docs/adr/0064) block pickups on their own. */
export const BLOCKING_WARNINGS: ShiftWarningKind[] = ["conflict"];

export interface WarningShift {
  id: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  /** Shown in a conflict message, e.g. "Dr. Lee 8:00–16:00". */
  label?: string;
}

export interface WarningInput {
  candidate: WarningShift;
  /** The Scribe's other assigned Shifts around that time (any order; the candidate is ignored if present). */
  otherShifts: WarningShift[];
  /** The Scribe's pending or approved Time Off Requests around that time. */
  timeOff: { startDate: string; endDate: string }[];
  lastDayAvailable: string | null;
  limits: ScheduleSettings;
  /** The Scribe's Recurring Unavailability (information only, OFF6). */
  weeklyUnavailable?: WeeklyUnavailable[];
  /** The Shift's language and gender needs and what the Scribe's record says (warning only). */
  needs?: ShiftNeeds;
  traits?: ScribeTraits;
}

const hours = (s: { startsAt: string; endsAt: string }) => Math.max(0, Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 3_600_000;
const fmtHours = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));

/** The Sunday on or before the date (overtime weeks run Sunday to Saturday). */
export function sundayOf(date: string): string {
  // Remembered: warnings and ranking ask for the same few dates thousands of times (docs/performance.md).
  let sunday = sundays.get(date);
  if (sunday === undefined) {
    sunday = addDays(date, -weekdayOf(date));
    if (sundays.size > 5000) sundays.clear();
    sundays.set(date, sunday);
  }
  return sunday;
}
const sundays = new Map<string, string>();

/**
 * A Shift's local start date, remembered per Shift object: ranking checks every Scribe's other
 * Shifts against every gap, so the same objects come back thousands of times (docs/performance.md).
 */
export function shiftDay(s: { startsAt: string; timezone: string }): string {
  let day = shiftDays.get(s);
  if (day === undefined) {
    day = zonedParts(s.startsAt, s.timezone).date;
    shiftDays.set(s, day);
  }
  return day;
}
const shiftDays = new WeakMap<object, string>();

/** Warnings for giving `candidate` to a Scribe. Pure: callers load the rows. */
export function shiftWarnings(input: WarningInput): ShiftWarning[] {
  const { candidate, limits } = input;
  const out: ShiftWarning[] = [];
  const others = input.otherShifts.filter((s) => s.id !== candidate.id);
  const cs = Date.parse(candidate.startsAt);
  const ce = Date.parse(candidate.endsAt);
  const day = zonedParts(candidate.startsAt, candidate.timezone).date;

  const clash = others.find((s) => Date.parse(s.startsAt) < ce && cs < Date.parse(s.endsAt));
  if (clash) out.push({ kind: "conflict", message: `Overlaps another shift${clash.label ? ` (${clash.label})` : ""}` });

  if (input.timeOff.some((u) => u.startDate <= day && day <= u.endDate))
    out.push({ kind: "time_off", message: "Has time off that day" });

  const weekly = input.weeklyUnavailable?.length ? unavailableFor(input.weeklyUnavailable, candidate) : null;
  if (weekly) out.push({ kind: "unavailable", message: `Usually unavailable: ${describeUnavailable(weekly)}` });

  if (input.needs) for (const m of needsFit(input.traits ?? {}, input.needs).misses) out.push({ kind: "needs", message: m });

  if (input.lastDayAvailable && day > input.lastDayAvailable)
    out.push({ kind: "after_last_day", message: `After their last day available (${input.lastDayAvailable})` });

  const dayOf = shiftDay;
  const week = sundayOf(day);
  const weekHours = others.filter((s) => sundayOf(dayOf(s)) === week).reduce((a, s) => a + hours(s), 0) + hours(candidate);
  if (weekHours > limits.weeklyHoursLimit)
    out.push({ kind: "overtime_week", message: `${fmtHours(weekHours)} hours that week (limit ${fmtHours(limits.weeklyHoursLimit)})` });

  if (limits.dailyHoursLimit != null) {
    const dayHours = others.filter((s) => dayOf(s) === day).reduce((a, s) => a + hours(s), 0) + hours(candidate);
    if (dayHours > limits.dailyHoursLimit)
      out.push({ kind: "overtime_day", message: `${fmtHours(dayHours)} hours that day (limit ${fmtHours(limits.dailyHoursLimit)})` });
  }
  return out;
}
