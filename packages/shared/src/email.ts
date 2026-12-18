/**
 * Email Templates, placeholders and the email API contract, shared by the
 * Templates screen (live preview) and the API (sending). Rendering lives here
 * so the preview always matches what is sent.
 */
import { z } from "zod";
import type { EmailTemplateSystemKey } from "./domain";

/** Placeholders the Admin can put in an Email Template, in picker order. */
export const PLACEHOLDERS = [
  { key: "provider.name", label: "Provider name", sample: "Dr. Avery Lin" },
  { key: "scribe.name", label: "Scribe name", sample: "Taylor Kim" },
  { key: "scribe.first_name", label: "Scribe first name", sample: "Taylor" },
  { key: "shift.date", label: "Shift date", sample: "Tuesday, Jan 5" },
  { key: "shift.time", label: "Shift time", sample: "8:00 AM – 5:00 PM" },
  { key: "site.name", label: "Site name", sample: "North Clinic" },
  { key: "booking.link", label: "Booking link", sample: "https://app.example.com/book/abc123" },
  { key: "scribe.lda", label: "Scribe LDA", sample: "Friday, Mar 12" },
  { key: "picked_up_by.name", label: "Scribe who picked up the shift", sample: "Jordan Lee" },
  { key: "open.reason", label: "Why the shift is open", sample: "a scribe call-out" },
  { key: "admin.name", label: "Your name", sample: "Ale" },
  { key: "week.range", label: "Week (weekly preview)", sample: "Jan 4 – Jan 10" },
  { key: "week.schedule", label: "Week's shifts and scribes (weekly preview)", sample: "Mon, Jan 4 · 8:00 AM – 5:00 PM · North Clinic · Taylor Kim\nTue, Jan 5 · 8:00 AM – 5:00 PM · North Clinic · not yet assigned" },
] as const;
export type PlaceholderKey = (typeof PLACEHOLDERS)[number]["key"];
export type PlaceholderValues = Partial<Record<PlaceholderKey, string>>;

export const SAMPLE_VALUES: PlaceholderValues = Object.fromEntries(PLACEHOLDERS.map((p) => [p.key, p.sample]));

const PLACEHOLDER_RE = /\{\{\s*([a-z_]+(?:\.[a-z_]+)*)\s*\}\}/g;

/** Placeholder keys used in a text, in order of first use. */
export function findPlaceholders(text: string): string[] {
  const seen = new Set<string>();
  for (const m of text.matchAll(PLACEHOLDER_RE)) seen.add(m[1]!);
  return [...seen];
}

export interface RenderResult {
  text: string;
  /** Placeholders that had no value (rendered as empty). */
  missing: string[];
  /** Placeholders that are not in PLACEHOLDERS (probably a typo). */
  unknown: string[];
}

const KNOWN = new Set<string>(PLACEHOLDERS.map((p) => p.key));

/** Fills {{placeholders}}. Missing values render as empty text and are reported. */
export function renderTemplate(text: string, values: PlaceholderValues): RenderResult {
  const missing = new Set<string>();
  const unknown = new Set<string>();
  const out = text.replace(PLACEHOLDER_RE, (_m, key: string) => {
    if (!KNOWN.has(key)) {
      unknown.add(key);
      return "";
    }
    const v = values[key as PlaceholderKey];
    if (v === undefined || v === "") {
      missing.add(key);
      return "";
    }
    return v;
  });
  return { text: out, missing: [...missing], unknown: [...unknown] };
}

/** Parses an ISO date-time; tolerates a missing seconds part ("2027-01-05T13:00Z"). */
function parseIso(iso: string): Date | null {
  let d = new Date(iso);
  if (Number.isNaN(d.getTime())) d = new Date(iso.replace(/T(\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$/, "T$1:00$3"));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "Tuesday, Jan 5" in the given time zone. Returns the input unchanged if it isn't a date. */
export function formatShiftDate(iso: string, timeZone: string): string {
  const d = parseIso(iso);
  return d ? new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone }).format(d) : iso;
}

/** "8:00 AM – 5:00 PM" in the given time zone. */
export function formatShiftTimeRange(startIso: string, endIso: string, timeZone: string): string {
  const f = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  const a = parseIso(startIso);
  const b = parseIso(endIso);
  return a && b ? `${f.format(a)} – ${f.format(b)}` : `${startIso} – ${endIso}`;
}

/** Default text for the system templates. Seeded per org; the Admin can edit or reset them. */
export const DEFAULT_SYSTEM_TEMPLATES: Record<EmailTemplateSystemKey, { name: string; subject: string; body: string; description: string }> = {
  provider_notice: {
    name: "Provider notice: scribe changed",
    description: "Sent automatically to a provider (and their team) when the scribe on their shift changes and they weren't told it was open.",
    subject: "Scribe update for your shift on {{shift.date}}",
    body: `Hi {{provider.name}},

{{scribe.name}} will be your scribe for your shift on {{shift.date}}, {{shift.time}} at {{site.name}}.

Thanks,
{{admin.name}}`,
  },
  provider_unfilled: {
    name: "Provider notice: shift unfilled",
    description: "Sent automatically to a provider (and their team) when their shift loses its scribe, with the reason.",
    subject: "Your shift on {{shift.date}} doesn't have a scribe yet",
    body: `Hi {{provider.name}},

Your shift on {{shift.date}}, {{shift.time}} at {{site.name}} doesn't have a scribe at the moment because of {{open.reason}}. We're working on covering it and will let you know as soon as a scribe is confirmed.

Thanks,
{{admin.name}}`,
  },
  shift_reminder: {
    name: "Shift reminder",
    description: "Sent automatically to a scribe's personal email the day before their shift.",
    subject: "Reminder: your shift tomorrow at {{site.name}}",
    body: `Hi {{scribe.first_name}},

A reminder that you're scribing for {{provider.name}} tomorrow, {{shift.date}}, {{shift.time}} at {{site.name}}.

If anything has changed, let me know as soon as you can.

Thanks,
{{admin.name}}`,
  },
  booking_invite: {
    name: "Booking link invite",
    description: "Sent to a new scribe with their booking link for an intro meeting.",
    subject: "Welcome! Choose a time for our intro meeting",
    body: `Hi {{scribe.first_name}},

Welcome to the team! I'd like to set up a short intro meeting. Please pick a time that works for you here:

{{booking.link}}

Thanks,
{{admin.name}}`,
  },
  lda_request: {
    name: "LDA request",
    description: "Sent automatically to ask a scribe to confirm their last day available.",
    subject: "Please confirm your last day available",
    body: `Hi {{scribe.first_name}},

Could you confirm your last day available? Our records currently show: {{scribe.lda}}.

Just reply to this email with the date, or let me know if you're not planning to leave.

Thanks,
{{admin.name}}`,
  },
  pickup_confirmation: {
    name: "Pickup confirmation",
    description: "Sent automatically to a scribe's personal email when they get a shift they picked up in the scribe portal.",
    subject: "You're confirmed for {{shift.date}} at {{site.name}}",
    body: `Hi {{scribe.first_name}},

You're confirmed for the shift you picked up: {{shift.date}}, {{shift.time}} at {{site.name}} with {{provider.name}}. It's on your schedule in the scribe portal.

Thanks,
{{admin.name}}`,
  },
  posted_shift_taken: {
    name: "Posted shift taken",
    description: "Sent automatically to a scribe when another scribe takes the shift they posted for pickup.",
    subject: "Your shift on {{shift.date}} was picked up",
    body: `Hi {{scribe.first_name}},

{{picked_up_by.name}} picked up the shift you posted: {{shift.date}}, {{shift.time}} at {{site.name}} with {{provider.name}}. You're no longer on it.

Thanks,
{{admin.name}}`,
  },
  provider_weekly_preview: {
    name: "Provider weekly preview",
    description: "Sent automatically each week to every provider with shifts next week, naming their scribes.",
    subject: "Your scribes for {{week.range}}",
    body: `Hi {{provider.name}},

Here are your scribes for next week ({{week.range}}):

{{week.schedule}}

If anything looks wrong, just reply to this email.

Thanks,
{{admin.name}}`,
  },
  provider_coverage_found: {
    name: "Provider notice: coverage found",
    description: "Sent automatically to a provider (and their team) when a shift they were told was open gets a scribe.",
    subject: "Coverage found for your shift on {{shift.date}}",
    body: `Hi {{provider.name}},

Good news: we found coverage for your shift on {{shift.date}}, {{shift.time}} at {{site.name}}. {{scribe.name}} will be your scribe.

Thanks,
{{admin.name}}`,
  },
  provider_still_open: {
    name: "Provider notice: still looking",
    description: "Sent automatically to a provider (and their team) when a shift they were told about is still open close to the day.",
    subject: "Still looking for a scribe for {{shift.date}}",
    body: `Hi {{provider.name}},

A quick update: we're still looking for a scribe for your shift on {{shift.date}}, {{shift.time}} at {{site.name}} ({{open.reason}}). We'll let you know as soon as it's covered.

Thanks,
{{admin.name}}`,
  },
  assigned_confirmation: {
    name: "Shift assigned",
    description: "Sent automatically to a scribe's personal email when a manager puts them on a shift.",
    subject: "You're scheduled for {{shift.date}} at {{site.name}}",
    body: `Hi {{scribe.first_name}},

You're now scheduled for {{shift.date}}, {{shift.time}} at {{site.name}} with {{provider.name}}. It's on your schedule in the scribe portal.

If you can't make it, let me know as soon as you can.

Thanks,
{{admin.name}}`,
  },
  scribe_released: {
    name: "No longer needed on a shift",
    description: "Sent automatically to a scribe when they come off a shift (time off, call-out or reassigned).",
    subject: "You're no longer on {{shift.date}} at {{site.name}}",
    body: `Hi {{scribe.first_name}},

You're no longer scheduled for {{shift.date}}, {{shift.time}} at {{site.name}} with {{provider.name}}, so you don't need to come in for it.

Thanks,
{{admin.name}}`,
  },
};

/** Which placeholders each system template can fill when it is sent automatically. */
export const SYSTEM_TEMPLATE_PLACEHOLDERS: Record<EmailTemplateSystemKey, PlaceholderKey[]> = {
  provider_notice: ["provider.name", "scribe.name", "shift.date", "shift.time", "site.name", "admin.name"],
  provider_unfilled: ["provider.name", "shift.date", "shift.time", "site.name", "open.reason", "admin.name"],
  shift_reminder: ["scribe.name", "scribe.first_name", "provider.name", "shift.date", "shift.time", "site.name", "admin.name"],
  booking_invite: ["scribe.name", "scribe.first_name", "booking.link", "admin.name"],
  lda_request: ["scribe.name", "scribe.first_name", "scribe.lda", "admin.name"],
  pickup_confirmation: ["scribe.name", "scribe.first_name", "provider.name", "shift.date", "shift.time", "site.name", "admin.name"],
  posted_shift_taken: ["scribe.name", "scribe.first_name", "picked_up_by.name", "provider.name", "shift.date", "shift.time", "site.name", "admin.name"],
  provider_weekly_preview: ["provider.name", "week.range", "week.schedule", "admin.name"],
  provider_coverage_found: ["provider.name", "scribe.name", "shift.date", "shift.time", "site.name", "open.reason", "admin.name"],
  provider_still_open: ["provider.name", "shift.date", "shift.time", "site.name", "open.reason", "admin.name"],
  assigned_confirmation: ["scribe.name", "scribe.first_name", "provider.name", "shift.date", "shift.time", "site.name", "admin.name"],
  scribe_released: ["scribe.name", "scribe.first_name", "provider.name", "shift.date", "shift.time", "site.name", "admin.name"],
};

// ---- API contract -------------------------------------------------------

export const EmailRecipientRef = z.object({ type: z.enum(["provider", "scribe"]), id: z.string().min(1) });
export type EmailRecipientRef = z.infer<typeof EmailRecipientRef>;

/** A person the Admin can email: Providers by their email, Scribes by their personal email. */
export const EmailRecipient = EmailRecipientRef.extend({ name: z.string(), email: z.string().nullable() });
export type EmailRecipient = z.infer<typeof EmailRecipient>;

export const SendEmailInput = z.object({
  templateId: z.string().nullable().optional(),
  subject: z.string().min(1),
  body: z.string().min(1),
  recipients: z.array(EmailRecipientRef).min(1).max(100),
  /** Optional Shift that fills {{shift.*}}, {{site.name}} and the other person's name. */
  shiftId: z.string().nullable().optional(),
});
export type SendEmailInput = z.infer<typeof SendEmailInput>;

export const RenderedEmail = z.object({
  recipient: EmailRecipient,
  subject: z.string(),
  body: z.string(),
  missing: z.array(z.string()),
});
export type RenderedEmail = z.infer<typeof RenderedEmail>;

export const SendEmailResult = z.object({
  /** gmail: sent from the Admin's Gmail. compose: Google not connected, open composeUrl per email. */
  mode: z.enum(["gmail", "compose"]),
  results: z.array(
    z.object({
      recipient: EmailRecipient,
      status: z.enum(["sent", "needs_manual", "failed", "skipped"]),
      composeUrl: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ),
});
export type SendEmailResult = z.infer<typeof SendEmailResult>;

const hhmm = z.string().regex(/^\d{2}:\d{2}$/, "HH:MM");

export const EmailSettingsInput = z.object({
  providerNoticesOn: z.boolean(),
  shiftRemindersOn: z.boolean(),
  /** Emails when a Scribe gets a shift they picked up: to them, and to the Scribe who posted it. */
  pickupEmailsOn: z.boolean(),
  reminderHour: z.number().int().min(0).max(23),
  /** Automatic emails page. Defaults let older callers send the settings without these. */
  providerOpenNoticesOn: z.boolean().default(true),
  openNoticeTiming: z.enum(["right_away", "days_before"]).default("right_away"),
  openNoticeDays: z.number().int().min(1).max(120).default(14),
  stillOpenReminderOn: z.boolean().default(false),
  stillOpenReminderDays: z.number().int().min(1).max(60).default(7),
  coverageFoundOn: z.boolean().default(true),
  assignEmailsOn: z.boolean().default(true),
  releasedEmailsOn: z.boolean().default(true),
  scribeEmailDays: z.number().int().min(1).max(365).default(90),
  providerTeamCopiesOn: z.boolean().default(true),
  bookingWeekdays: z.array(z.number().int().min(0).max(6)).min(1),
  bookingStartTime: hhmm,
  bookingEndTime: hhmm,
  bookingTimezone: z.string().min(1),
  meetingMinutes: z.number().int().min(10).max(180),
  bookingHorizonDays: z.number().int().min(1).max(60),
  bookingMinNoticeHours: z.number().int().min(0).max(168),
});
export type EmailSettingsInput = z.infer<typeof EmailSettingsInput>;
/** Settings > Email's on/off switches for automatic emails. */
export type EmailSwitch = {
  [K in keyof EmailSettingsInput]: EmailSettingsInput[K] extends boolean ? K : never;
}[keyof EmailSettingsInput];

/** CHT9: how much each template is used: last send and sends since the start of this month. */
export const TemplateStats = z.object({
  templateId: z.string(),
  lastSentAt: z.string().nullable(),
  sentThisMonth: z.number(),
});
export type TemplateStats = z.infer<typeof TemplateStats>;

/**
 * CHT9: the Settings > Email switch that turns each automatic email on or off. Automatic emails
 * not listed here have no switch of their own (they go out when you act, e.g. a Booking Link).
 */
export const SYSTEM_TEMPLATE_SWITCH: Partial<Record<EmailTemplateSystemKey, EmailSwitch>> = {
  provider_notice: "providerNoticesOn",
  provider_unfilled: "providerOpenNoticesOn",
  provider_coverage_found: "coverageFoundOn",
  provider_still_open: "stillOpenReminderOn",
  assigned_confirmation: "assignEmailsOn",
  scribe_released: "releasedEmailsOn",
  shift_reminder: "shiftRemindersOn",
  pickup_confirmation: "pickupEmailsOn",
  posted_shift_taken: "pickupEmailsOn",
};

export const EmailStatus = z.object({
  google: z
    .object({ email: z.string(), scopes: z.array(z.string()), missingScopes: z.array(z.string()), connectedAt: z.string() })
    .nullable(),
  settings: EmailSettingsInput,
});
export type EmailStatus = z.infer<typeof EmailStatus>;

export const OutboxEmail = z.object({
  id: z.string(),
  kind: z.enum(["manual", "provider_notice", "shift_reminder", "booking_invite", "pickup_email", "open_shift_digest", "segment_message", "provider_preview", "clinic_notice", "notification", "briefing", "leadership_report", "provider_pulse", "scribe_intro", "weekly_schedule", "scribe_shift_email"]),
  toEmail: z.string(),
  toName: z.string().nullable(),
  subject: z.string(),
  status: z.enum(["sent", "needs_manual", "opened_manually", "failed", "dismissed", "bounced"]),
  error: z.string().nullable(),
  composeUrl: z.string(),
  sentAt: z.string().nullable(),
  createdAt: z.string(),
});
export type OutboxEmail = z.infer<typeof OutboxEmail>;

/** Gmail's compose window, prefilled. Used when Google is not connected (docs/adr/0005). */
export function gmailComposeUrl(to: string, subject: string, body: string): string {
  const p = new URLSearchParams({ view: "cm", fs: "1", to, su: subject, body });
  return `https://mail.google.com/mail/?${p.toString()}`;
}

// ---- Intro Meetings and Booking Link -----------------------------------

export const INTRO_MEETING_STATUSES = ["link_sent", "booked", "done", "cancelled"] as const;

export const IntroMeeting = z.object({
  id: z.string(),
  scribeId: z.string(),
  scribeName: z.string(),
  scribeEmail: z.string().nullable(),
  status: z.enum(INTRO_MEETING_STATUSES),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  meetLink: z.string().nullable(),
  createdAt: z.string(),
});
export type IntroMeeting = z.infer<typeof IntroMeeting>;

export const CreateBookingLinkResult = z.object({
  meeting: IntroMeeting,
  /** Raw Booking Link. Shown once; only its hash is stored. */
  bookingUrl: z.string(),
  email: z.object({ status: z.enum(["sent", "needs_manual", "failed", "skipped"]), composeUrl: z.string().nullable(), error: z.string().nullable() }),
});
export type CreateBookingLinkResult = z.infer<typeof CreateBookingLinkResult>;

/** What the public Booking Link page sees. Only the Scribe's first name; no other personal data. */
export const PublicBooking = z.object({
  firstName: z.string(),
  status: z.enum(INTRO_MEETING_STATUSES),
  timezone: z.string(),
  meetingMinutes: z.number(),
  startsAt: z.string().nullable(),
  meetLink: z.string().nullable(),
  /** Free slot start times (ISO, UTC). Empty when booked or the calendar is not connected. */
  slots: z.array(z.string()),
  calendarConnected: z.boolean(),
  /** Who runs the meeting (PUB8). */
  hostName: z.string().nullable().optional(),
});
export type PublicBooking = z.infer<typeof PublicBooking>;

export const BookSlotInput = z.object({ startsAt: z.string().datetime({ offset: true }) });
