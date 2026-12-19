/**
 * Notifications and messaging (workstream 6): notification channels and preferences, web push,
 * Notices with acknowledgement, Segment Messages, Clinic Contacts, Shift Comments, send-later
 * Announcement reminders, email delivery problems, SMS and the WhatsApp Business number.
 * Pure types and rules shared by web, api and the future phone apps. No patient information
 * anywhere (docs/adr/0004).
 */
import { z } from "zod";
import { NotificationKind } from "./activity";
import { dateFormat } from "./intl";

const id = z.string().min(1);
const shortText = (max: number) => z.string().trim().min(1).max(max);

// ---------------------------------------------------------------------------
// Channels and per-user preferences

export const NOTIFICATION_CHANNELS = ["in_app", "push", "email", "sms"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

/**
 * Each user's own notification settings. The bell (in-app) is always on. Push is on by
 * default once the user allows it on a device. Email and SMS are opt-in: Ale asked
 * (2026-12-17) that texts be opt-in per Scribe, since urgent shifts can come at any hour.
 */
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * Per-kind, per-channel switches (EVE8, docs/adr/0044): the kinds a user turned off for push,
 * email or texts. The bell always gets everything.
 */
export const ChannelOff = z.object({
  push: z.array(NotificationKind).max(120).default([]),
  email: z.array(NotificationKind).max(120).default([]),
  sms: z.array(NotificationKind).max(120).default([]),
});
export type ChannelOff = z.infer<typeof ChannelOff>;
export const NO_CHANNELS_OFF: ChannelOff = { push: [], email: [], sms: [] };

export const NotificationPrefs = z.object({
  push: z.boolean(),
  email: z.boolean(),
  /** Texts for urgent notifications only (call-outs, same-day open shifts). */
  sms: z.boolean(),
  /** Kinds the user doesn't want outside the bell (push, email, SMS). Older form of `off`; still honoured. */
  muted: z.array(NotificationKind).max(120),
  /** Number for texts. Managers set it here; for Scribes it defaults to the phone in the directory. */
  smsPhone: z.string().trim().max(40).nullable().optional(),
  /** Kinds turned off per channel (EVE8). */
  off: ChannelOff.optional(),
  /** Quiet hours, org time ("22:00" to "07:00"): phone notifications wait until they end. Urgent ones don't. */
  quietStart: hhmm.nullable().optional(),
  quietEnd: hhmm.nullable().optional(),
  /** One email a day (7 AM) with everything instead of an email each time. Urgent ones still come at once. */
  digest: z.boolean().optional(),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefs>;

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  push: true,
  email: false,
  sms: false,
  muted: [],
  smsPhone: null,
  off: NO_CHANNELS_OFF,
  quietStart: null,
  quietEnd: null,
  digest: false,
};

export const NotificationPrefsView = NotificationPrefs.extend({
  /** Where email and texts would go, so the user can spot a typo. */
  emailTo: z.string().nullable(),
  smsTo: z.string().nullable(),
  /** False while the org hasn't turned texts on (then the SMS switch is disabled). */
  smsAvailable: z.boolean(),
  /** False until VAPID keys are set as Worker secrets. */
  pushAvailable: z.boolean(),
  /** Devices this user has allowed push on. */
  pushDevices: z.number(),
});
export type NotificationPrefsView = z.infer<typeof NotificationPrefsView>;

/**
 * Kinds that can't be fully switched off (EVE8): someone may be standing at a closed clinic, or a
 * shift may go uncovered. They always reach the user's devices that have notifications on, and
 * skip quiet hours and the daily email.
 */
export const LOCKED_KINDS: readonly NotificationKind[] = ["call_out", "site_emergency", "standby_call", "shift_cancelled", "running_late"];
export const isLockedKind = (k: NotificationKind) => LOCKED_KINDS.includes(k);

/** Which channels a notification goes to for one user, besides the bell. Pure, so it is easy to test. */
export function channelsFor(
  kind: NotificationKind,
  urgent: boolean,
  prefs: NotificationPrefs,
  available: { push: boolean; email: boolean; sms: boolean },
): NotificationChannel[] {
  const out: NotificationChannel[] = ["in_app"];
  const locked = isLockedKind(kind);
  const off = prefs.off ?? NO_CHANNELS_OFF;
  if (locked) {
    if (available.push) out.push("push");
  } else {
    if (prefs.muted.includes(kind)) return out;
    if (prefs.push && available.push && !off.push.includes(kind)) out.push("push");
  }
  if (prefs.email && available.email && !off.email.includes(kind) && !(prefs.digest && !urgent && !locked)) out.push("email");
  // Texts cost money and can wake people up: urgent only, and only if the user opted in.
  if (urgent && prefs.sms && available.sms && !off.sms.includes(kind)) out.push("sms");
  return out;
}

/** True when this notification waits for the daily email instead of its own email (EVE8). */
export function goesInDigest(kind: NotificationKind, urgent: boolean, prefs: NotificationPrefs): boolean {
  const off = prefs.off ?? NO_CHANNELS_OFF;
  return !!prefs.digest && prefs.email && !urgent && !isLockedKind(kind) && !prefs.muted.includes(kind) && !off.email.includes(kind);
}

const minutesOf = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

/** Minutes past midnight in a time zone. */
export function minutesIn(now: Date, timeZone: string): number {
  const parts = dateFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
  const m = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return (h % 24) * 60 + m;
}

/**
 * When quiet hours end, if `now` is inside them; else null. Quiet hours may cross midnight
 * ("22:00" to "07:00"). Equal start and end means no quiet hours.
 */
export function quietUntil(prefs: Pick<NotificationPrefs, "quietStart" | "quietEnd">, now: Date, timeZone: string): Date | null {
  if (!prefs.quietStart || !prefs.quietEnd || prefs.quietStart === prefs.quietEnd) return null;
  const start = minutesOf(prefs.quietStart);
  const end = minutesOf(prefs.quietEnd);
  const cur = minutesIn(now, timeZone);
  const inside = start < end ? cur >= start && cur < end : cur >= start || cur < end;
  if (!inside) return null;
  const wait = (end - cur + 1440) % 1440;
  const at = new Date(now.getTime() + wait * 60_000);
  at.setUTCSeconds(0, 0);
  return at;
}

/**
 * What the notifications table groups kinds under (EVE8), so the long list reads in chunks.
 * Order here is the order on the page.
 */
export const NOTIFICATION_GROUPS = ["Shifts and coverage", "Requests and approvals", "Time and pay", "People and training", "Tasks, chat and mentions", "System"] as const;
export type NotificationGroup = (typeof NOTIFICATION_GROUPS)[number];
export const NOTIFICATION_KIND_GROUP: Record<NotificationKind, NotificationGroup> = {
  pickup_requested: "Requests and approvals",
  shift_claimed: "Shifts and coverage",
  shift_posted: "Shifts and coverage",
  time_off_requested: "Requests and approvals",
  call_out: "Shifts and coverage",
  coverage_needed: "Shifts and coverage",
  suggestions_ready: "Requests and approvals",
  change_requested: "Requests and approvals",
  scribe_change_requested: "Requests and approvals",
  scribe_change_decided: "Requests and approvals",
  meeting_booked: "People and training",
  overtime_warning: "Time and pay",
  system_alert: "System",
  pattern_ending: "Shifts and coverage",
  coverage_alert: "Shifts and coverage",
  swap_requested: "Requests and approvals",
  call_out_prompt: "Shifts and coverage",
  call_out_decided: "Requests and approvals",
  time_card_correction: "Time and pay",
  shift_added: "Shifts and coverage",
  shift_removed: "Shifts and coverage",
  request_denied: "Requests and approvals",
  time_off_denied: "Requests and approvals",
  time_off_approved: "Requests and approvals",
  time_card_decided: "Time and pay",
  time_card_reminder: "Time and pay",
  open_shift: "Shifts and coverage",
  kudos: "People and training",
  shout_out: "People and training",
  schedule_published: "Shifts and coverage",
  shift_cancelled: "Shifts and coverage",
  shift_comment: "Tasks, chat and mentions",
  notice: "Tasks, chat and mentions",
  announcement_reminder: "Tasks, chat and mentions",
  email_problem: "System",
  swap: "Requests and approvals",
  standby_call: "Shifts and coverage",
  missing_clock_in: "Time and pay",
  requirement_expiring: "People and training",
  credential_submitted: "Requests and approvals",
  credential_decided: "People and training",
  probation_review: "People and training",
  people_followup: "People and training",
  training_signoff: "People and training",
  automation_rule: "Tasks, chat and mentions",
  task_rule: "Tasks, chat and mentions",
  running_late: "Shifts and coverage",
  site_emergency: "Shifts and coverage",
  waitlist_offer: "Shifts and coverage",
  schedule_changed: "Shifts and coverage",
  provider_ending: "Shifts and coverage",
  coverage_commitment: "Shifts and coverage",
  site_checklist: "People and training",
  time_off_reminder: "Requests and approvals",
  leave_requested: "Requests and approvals",
  clock_out_missing: "Time and pay",
  pay_period_close: "Time and pay",
  attendance_points: "Time and pay",
  chat_message: "Tasks, chat and mentions",
  job_missed: "System",
  usage_warning: "System",
  access_review_due: "System",
  pulse: "People and training",
  exit_survey: "People and training",
  portal_feedback: "Tasks, chat and mentions",
  check_out_issue: "Shifts and coverage",
  stale_requests: "Requests and approvals",
  task_age: "Tasks, chat and mentions",
  task_assigned: "Tasks, chat and mentions",
  task_deadline: "Tasks, chat and mentions",
  task_deadline_moved: "Tasks, chat and mentions",
  unusual_pattern: "Shifts and coverage",
  mention: "Tasks, chat and mentions",
  tomorrow_risks: "Shifts and coverage",
  confirm_shifts: "Shifts and coverage",
  snooze_ended: "Tasks, chat and mentions",
  client_followup: "Tasks, chat and mentions",
  day_summary: "Tasks, chat and mentions",
};

/** Labels for the kinds a user can mute, grouped for the settings screen. */
export const NOTIFICATION_KIND_LABELS: Partial<Record<NotificationKind, string>> = {
  pickup_requested: "Pickup requests",
  shift_claimed: "Shifts picked up",
  shift_posted: "Shifts posted for pickup",
  time_off_requested: "Time-off requests",
  coverage_needed: "Coverage needed",
  suggestions_ready: "Assistant suggestions",
  change_requested: "Change requests",
  scribe_change_requested: "Scribe change requests to approve",
  scribe_change_decided: "Scribe change request decisions",
  meeting_booked: "Intro meetings booked",
  overtime_warning: "Overtime warnings",
  shift_added: "Shifts added to my schedule",
  shift_removed: "Shifts taken off my schedule",
  request_denied: "Pickup requests turned down",
  time_off_denied: "Time off turned down",
  time_off_approved: "Time off approved",
  open_shift: "New open shifts",
  shift_comment: "Shift comments",
  notice: "Notices",
  announcement_reminder: "Announcement reminders",
  email_problem: "Email delivery problems",
  call_out: "Call-outs",
  coverage_alert: "Open shifts still uncovered",
  swap_requested: "Shift swaps to approve",
  pattern_ending: "Regular schedules ending soon",
  schedule_published: "Schedule published",
  shift_cancelled: "Shifts cancelled",
  call_out_prompt: "Call-out follow-ups",
  call_out_decided: "Call-out decisions",
  swap: "Shift swaps",
  standby_call: "Standby requests",
  kudos: "Thank-yous",
  shout_out: "Shout-outs from colleagues",
  missing_clock_in: "Missed clock-ins",
  requirement_expiring: "Badges and trainings expiring",
  credential_submitted: "Credentials to approve",
  credential_decided: "Credential decisions",
  probation_review: "Probation reviews due",
  people_followup: "Onboarding, offboarding and coaching follow-ups",
  training_signoff: "Training shifts to sign off",
  time_card_correction: "Time card corrections to approve",
  time_card_decided: "Time card correction decisions",
  time_card_reminder: "Time card deadline reminders",
  running_late: "Scribes running late",
  site_emergency: "Site closed today",
  waitlist_offer: "Waitlisted shifts open again",
  schedule_changed: "Changes to my schedule",
  provider_ending: "A provider I work with is leaving",
  coverage_commitment: "Coverage commitments at risk",
  site_checklist: "New site checklists",
  time_off_reminder: "Reminders to ask early for time off",
  leave_requested: "Leave of absence notices",
  clock_out_missing: "Forgot to clock out",
  pay_period_close: "Pay period close reminders",
  attendance_points: "Attendance points alerts",
  job_missed: "Background jobs that missed a run",
  usage_warning: "Free-plan limits near their cap",
  access_review_due: "Quarterly access review due",
  chat_message: "Chat messages",
  pulse: "Monthly pulse question",
  exit_survey: "Exit survey",
  portal_feedback: "Feedback from scribes",
  check_out_issue: "Problems at check-out",
  stale_requests: "Requests waiting over 2 days",
  task_age: "Tasks open over 24 hours",
  task_assigned: "Tasks assigned to me",
  task_deadline: "Task deadlines coming up or missed",
  task_deadline_moved: "Someone moved the deadline on a task I gave them",
  unusual_pattern: "Unusual call-out or lateness patterns",
  mention: "Someone @mentioned me",
  client_followup: "Client concerns overdue, renewals and business reviews coming up",
  tomorrow_risks: "Tomorrow's risk check (3 pm)",
  confirm_shifts: "Confirm my upcoming shifts",
  day_summary: "End-of-day summaries",
  system_alert: "System alerts",
  automation_rule: "My automation rules ran",
  task_rule: "My task rules added a task",
  snooze_ended: "Snoozed items coming back",
};

export const MANAGER_KINDS: NotificationKind[] = [
  "pickup_requested",
  "shift_claimed",
  "shift_posted",
  "time_off_requested",
  "coverage_needed",
  "suggestions_ready",
  "change_requested",
  "scribe_change_requested",
  "scribe_change_decided",
  "meeting_booked",
  "overtime_warning",
  "shift_comment",
  "announcement_reminder",
  "email_problem",
  "call_out",
  "coverage_alert",
  "swap_requested",
  "pattern_ending",
  "missing_clock_in",
  "requirement_expiring",
  "credential_submitted",
  "probation_review",
  "people_followup",
  "time_card_correction",
  "running_late",
  "coverage_commitment",
  "site_checklist",
  "leave_requested",
  "pay_period_close",
  "attendance_points",
  "job_missed",
  "usage_warning",
  "access_review_due",
  "chat_message",
  "portal_feedback",
  "check_out_issue",
  "stale_requests",
  "task_age",
  "task_assigned",
  "task_deadline",
  "task_deadline_moved",
  "unusual_pattern",
  "mention",
  "client_followup",
  "tomorrow_risks",
  "day_summary",
  "system_alert",
  "automation_rule",
  "task_rule",
  "snooze_ended",
];
export const SCRIBE_KINDS: NotificationKind[] = [
  "shift_added",
  "shift_removed",
  "request_denied",
  "time_off_denied",
  "time_off_approved",
  "open_shift",
  "shift_comment",
  "notice",
  "schedule_published",
  "shift_cancelled",
  "call_out_prompt",
  "call_out_decided",
  "swap",
  "standby_call",
  "kudos",
  "shout_out",
  "requirement_expiring",
  "credential_decided",
  "time_card_decided",
  "time_card_reminder",
  "site_emergency",
  "waitlist_offer",
  "schedule_changed",
  "provider_ending",
  "time_off_reminder",
  "clock_out_missing",
  "chat_message",
  "training_signoff",
  "pulse",
  "exit_survey",
  "confirm_shifts",
];

// ---------------------------------------------------------------------------
// Web push

export const PushSubscriptionInput = z.object({
  endpoint: z.string().url().max(1000).startsWith("https://"),
  keys: z.object({ p256dh: z.string().min(40).max(200), auth: z.string().min(10).max(60) }),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInput>;

/** What the service worker receives in each push (keep it small: push services cap at ~4 KB). */
export interface PushPayload {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  /** In-app path to open on tap. */
  link: string | null;
  /** Unread count for the app icon badge. */
  badge: number;
  urgent: boolean;
  actions: { action: "approve" | "deny"; title: string; path: string }[];
}

// ---------------------------------------------------------------------------
// Org-wide messaging settings (Settings > Notifications and messaging)

export const SMS_PROVIDERS = ["telnyx", "twilio"] as const;
export const SmsProvider = z.enum(SMS_PROVIDERS);
export type SmsProvider = z.infer<typeof SmsProvider>;

export const MessagingSettings = z.object({
  /** Friday email to each Provider naming their Scribes for next week. */
  providerPreviewOn: z.boolean(),
  /** 0 = Sunday. */
  providerPreviewWeekday: z.number().int().min(0).max(6),
  /** Local hour (site time) the preview goes out. */
  providerPreviewHour: z.number().int().min(0).max(23),
  /** Email Clinic Contacts who asked for it when coverage changes in the next few days. */
  clinicNoticesOn: z.boolean(),
  /** Org-wide switch for texts. Paid; off until Ale decides (decision card). */
  smsOn: z.boolean(),
  smsProvider: SmsProvider.nullable(),
  /** Dedicated WhatsApp Business number (reverses part of docs/adr/0008). Off until Ale decides. */
  whatsappNumberOn: z.boolean(),
});
export type MessagingSettings = z.infer<typeof MessagingSettings>;

export const DEFAULT_MESSAGING_SETTINGS: MessagingSettings = {
  providerPreviewOn: true,
  providerPreviewWeekday: 5,
  providerPreviewHour: 12,
  clinicNoticesOn: true,
  smsOn: false,
  smsProvider: null,
  whatsappNumberOn: false,
};

export const MessagingSettingsView = MessagingSettings.extend({
  pushConfigured: z.boolean(),
  /** The provider's API key and sending number are set as Worker secrets. */
  smsConfigured: z.boolean(),
  /** Meta app secret, access token and phone number id are set as Worker secrets. */
  whatsappConfigured: z.boolean(),
  /** Webhook URL to paste into the Meta app (shown once configured). */
  whatsappWebhookUrl: z.string(),
});
export type MessagingSettingsView = z.infer<typeof MessagingSettingsView>;

// ---------------------------------------------------------------------------
// Clinic Contacts: people at a Site (clinic manager, front desk) told about coverage changes.

export const ClinicContactInput = z.object({
  siteId: id,
  name: shortText(120),
  /** e.g. "Clinic manager". */
  title: z.string().trim().max(80).nullable().optional(),
  email: z.string().trim().email().max(200).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  /** Email them when a Shift at their Site in the next few days changes Scribe or goes unfilled. */
  notifyCoverage: z.boolean().default(false),
});
export type ClinicContactInput = z.infer<typeof ClinicContactInput>;
export const ClinicContact = ClinicContactInput.extend({ id, siteName: z.string() });
export type ClinicContact = z.infer<typeof ClinicContact>;

/** How far ahead a coverage change triggers a Clinic Notice. */
export const CLINIC_NOTICE_DAYS = 7;

// ---------------------------------------------------------------------------
// Shift Comments: a short thread on a Shift between managers and its Scribe.

export const SHIFT_COMMENT_MAX = 500;
export const ShiftCommentInput = z.object({ body: shortText(SHIFT_COMMENT_MAX) });
export const ShiftComment = z.object({
  id,
  shiftId: id,
  authorName: z.string(),
  /** "manager" or "scribe", for the bubble's side and label. */
  authorRole: z.enum(["manager", "scribe"]),
  mine: z.boolean(),
  body: z.string(),
  createdAt: z.string(),
});
export type ShiftComment = z.infer<typeof ShiftComment>;

// ---------------------------------------------------------------------------
// Audiences (Segments) for Notices and Segment Messages

export const Segment = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }),
  z.object({ kind: z.literal("site"), siteIds: z.array(id).min(1).max(50) }),
  z.object({ kind: z.literal("division"), divisionIds: z.array(id).min(1).max(20) }),
  /** Scribes whose Last Day Available falls in this month (YYYY-MM). */
  z.object({ kind: z.literal("departing"), month: z.string().regex(/^\d{4}-\d{2}$/) }),
]);
export type Segment = z.infer<typeof Segment>;

export function describeSegment(s: Segment, names: Record<string, string> = {}): string {
  const list = (ids: string[]) => ids.map((i) => names[i] ?? "?").join(", ");
  switch (s.kind) {
    case "all":
      return "All active scribes";
    case "site":
      return `Scribes trained at ${list(s.siteIds)}`;
    case "division":
      return `Scribes working in ${list(s.divisionIds)}`;
    case "departing": {
      const [y, m] = s.month.split("-").map(Number);
      const label = new Date(Date.UTC(y!, m! - 1, 15)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
      return `Scribes leaving in ${label}`;
    }
  }
}

/** One email to every Scribe in a Segment, from the Admin's Gmail (personal email, else work email). */
export const SegmentMessageInput = z.object({
  segment: Segment,
  subject: shortText(200),
  body: shortText(5000),
});
export type SegmentMessageInput = z.infer<typeof SegmentMessageInput>;

export const SegmentPreview = z.object({
  count: z.number(),
  /** Scribes in the Segment with no email we can use. */
  noEmail: z.array(z.string()),
  sample: z.array(z.string()),
});
export type SegmentPreview = z.infer<typeof SegmentPreview>;

export const SegmentSendResult = z.object({ sent: z.number(), queued: z.number(), failed: z.number(), skipped: z.number() });
export type SegmentSendResult = z.infer<typeof SegmentSendResult>;

// ---------------------------------------------------------------------------
// Notices: policy or schedule notices shown in the scribe portal, optionally to acknowledge.

export const NoticeInput = z.object({
  title: shortText(120),
  body: shortText(3000),
  segment: Segment,
  /** Scribes must tap "I've read this"; managers see who hasn't. */
  requireAck: z.boolean(),
  /** A Document centre entry to link (POR5, docs/adr/0027). */
  documentId: id.nullable().optional(),
});
export type NoticeInput = z.infer<typeof NoticeInput>;

export const NoticeView = z.object({
  id,
  title: z.string(),
  body: z.string(),
  requireAck: z.boolean(),
  audience: z.string(),
  createdAt: z.string(),
  createdBy: z.string(),
  archivedAt: z.string().nullable(),
  recipients: z.number(),
  acknowledged: z.number(),
});
export type NoticeView = z.infer<typeof NoticeView>;

export const NoticeAckList = z.object({
  acknowledged: z.array(z.object({ scribeId: id, name: z.string(), at: z.string() })),
  pending: z.array(z.object({ scribeId: id, name: z.string() })),
});
export type NoticeAckList = z.infer<typeof NoticeAckList>;

/** A Notice as the Scribe sees it in the portal. */
export const MyNotice = z.object({
  id,
  title: z.string(),
  body: z.string(),
  requireAck: z.boolean(),
  createdAt: z.string(),
  acknowledgedAt: z.string().nullable(),
  /** Linked Document centre entry (POR5). */
  document: z.object({ id, title: z.string() }).nullable().optional(),
});
export type MyNotice = z.infer<typeof MyNotice>;

// ---------------------------------------------------------------------------
// Send-later reminders for Announcements (sending to WhatsApp stays one tap: docs/adr/0002)

export const AnnouncementReminderInput = z.object({
  shiftIds: z.array(id).min(1).max(30),
  /** ISO date-time to be reminded at. */
  remindAt: z.string().datetime({ offset: true }),
  note: z.string().trim().max(200).nullable().optional(),
});
export type AnnouncementReminderInput = z.infer<typeof AnnouncementReminderInput>;

export const AnnouncementReminder = z.object({
  id,
  shiftIds: z.array(id),
  remindAt: z.string(),
  note: z.string().nullable(),
  sentAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AnnouncementReminder = z.infer<typeof AnnouncementReminder>;

/** Next 7:00 local (today if it's still before 7, else tomorrow), as the default reminder time. */
export function nextSevenAm(now: Date): Date {
  const d = new Date(now);
  d.setHours(7, 0, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 1);
  return d;
}

// ---------------------------------------------------------------------------
// Email delivery problems (bounces and failed sends)

export const DeliveryProblem = z.object({
  id,
  to: z.string(),
  toName: z.string().nullable(),
  subject: z.string(),
  status: z.enum(["failed", "bounced", "needs_manual"]),
  error: z.string().nullable(),
  createdAt: z.string(),
  /** The Scribe or Provider whose address it was, to fix the typo. */
  person: z.object({ type: z.enum(["scribe", "provider"]), id, name: z.string() }).nullable(),
});
export type DeliveryProblem = z.infer<typeof DeliveryProblem>;

/** Finds the failed recipient in a bounce message (Gmail's mailer-daemon reply). */
export function bouncedRecipient(headers: Record<string, string>, snippet: string): string | null {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const failed = h["x-failed-recipients"];
  if (failed) return failed.split(",")[0]!.trim().toLowerCase();
  const m = snippet.match(/(?:wasn'?t delivered to|delivery to|could not be delivered to|address not found[^@]*?)\s*<?([^\s<>@]+@[^\s<>]+?\.[a-z]{2,})>?/i);
  return m ? m[1]!.toLowerCase() : null;
}

/**
 * CHT11: why an email didn't arrive, in plain words, and what fixes it. Reads the stored error
 * (a Gmail API error or the bounce text found by the delivery check).
 */
export interface DeliveryReason {
  reason: string;
  /** retry: sending again may work. fix_address: correct the address first. connect: reconnect Google. */
  fix: "retry" | "fix_address" | "connect";
}

export function deliveryReason(p: Pick<DeliveryProblem, "status" | "error">): DeliveryReason {
  const e = (p.error ?? "").toLowerCase();
  if (p.status === "needs_manual") return { reason: "Not sent yet: Google isn't connected.", fix: "connect" };
  if (/invalid email address/.test(e)) return { reason: "The address isn't a valid email.", fix: "fix_address" };
  if (/(not found|doesn'?t exist|does not exist|no such user|unknown user|user unknown|5\.1\.1|address couldn'?t be found|recipient rejected)/.test(e))
    return { reason: "The address doesn't exist. Check it for a typo.", fix: "fix_address" };
  if (/(mailbox (is )?full|over quota|quota exceeded for the recipient|insufficient storage|5\.2\.2)/.test(e)) return { reason: "Their mailbox is full. Try again in a day or two.", fix: "retry" };
  if (/(domain|dns|host) (not found|unknown)|domain name not found/.test(e)) return { reason: "The part after @ isn't a real email domain. Check it for a typo.", fix: "fix_address" };
  if (/(blocked|spam|rejected for policy|policy reasons)/.test(e)) return { reason: "Their email provider blocked it as possible spam.", fix: "retry" };
  if (/(rate limit|ratelimit|too many|429|user-rate|daily limit|sending limit)/.test(e)) return { reason: "Gmail's sending limit was reached. Try again later.", fix: "retry" };
  if (/(401|403|invalid_grant|token|unauthori[sz]ed|not connected|insufficient permission)/.test(e)) return { reason: "Roster's connection to Google needs to be renewed.", fix: "connect" };
  if (p.status === "bounced") return { reason: "It bounced back: the address may be wrong or the mailbox full.", fix: "fix_address" };
  return { reason: "Gmail didn't send it. Try again.", fix: "retry" };
}

/** Plain-words bounce text for the delivery check, from the start of a bounce message. */
export function bounceError(snippet: string): string {
  const r = deliveryReason({ status: "bounced", error: snippet });
  return r.reason === "It bounced back: the address may be wrong or the mailbox full."
    ? "Bounced: the address may be wrong or the mailbox is full."
    : `Bounced: ${r.reason}`;
}

// ---------------------------------------------------------------------------
// WhatsApp helpers: reply drafts (AI4) and Spanish Announcements (AI10)

export const TRANSLATE_LANGUAGES = ["es"] as const;
export const TranslateInput = z.object({ text: shortText(4000), to: z.enum(TRANSLATE_LANGUAGES) });
export type TranslateInput = z.infer<typeof TranslateInput>;

export const ReplyDraft = z.object({ text: z.string(), source: z.enum(["ai", "template"]) });
export type ReplyDraft = z.infer<typeof ReplyDraft>;

/**
 * A plain reply for a Task that came from WhatsApp, used when the AI is unavailable and as
 * the AI's starting point. Never repeats the original message (it isn't stored: docs/adr/0008).
 */
export function templateReply(input: {
  scribeFirstName: string | null;
  kind: "pick_up" | "drop" | "swap" | "other";
  taskStatus: "open" | "done" | "dismissed";
  shiftLabel: string | null;
  /** The Shift's Scribe now, if any. */
  shiftScribeIsSender: boolean | null;
}): string {
  const hi = input.scribeFirstName ? `Hi ${input.scribeFirstName}, ` : "Hi, ";
  const shift = input.shiftLabel ? ` (${input.shiftLabel})` : "";
  if (input.taskStatus === "open") return `${hi}got your request${shift}. I'm on it and will confirm soon.`;
  if (input.taskStatus === "dismissed") return `${hi}sorry, I couldn't make that change${shift}. Let me know if you want to talk about other options.`;
  switch (input.kind) {
    case "pick_up":
      return input.shiftScribeIsSender === false
        ? `${hi}that shift${shift} has already been covered. Thanks for offering!`
        : `${hi}you're confirmed for the shift${shift}. Thanks for picking it up!`;
    case "drop":
      return `${hi}you're off the shift${shift}. Thanks for letting me know early.`;
    case "swap":
      return `${hi}your swap${shift} is done. Check Roster for your updated schedule.`;
    default:
      return `${hi}all set${shift}. Thanks!`;
  }
}
