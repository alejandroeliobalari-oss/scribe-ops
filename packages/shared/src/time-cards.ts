/**
 * Time Card Corrections (docs/adr/0018). A Scribe tells their Chief Scribe that a past Shift's
 * clock-in or clock-out was wrong or missing, with the times they actually worked. It goes to
 * the Chief Scribe of the Shift's Provider's Division (and the senior roles), like time off.
 *
 * Corrections are due by 11:59 pm on the last day of the pay period (Settings > Time off,
 * every 2 weeks by default). Scribes get reminders before the cutoff (Ale, 2026-12-17: 2 days
 * before and the morning of). One sent after the cutoff is still accepted, marked Late, so the
 * chief can fix it later: a Late correction needs a historical time card correction in Workday
 * (Ale, 2026-12-17).
 *
 * Pure code and schemas shared by web, api and the future phone apps.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";
import { addDays, zonedTimeToUtc } from "./schedule";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");

/** Why the time card is wrong. */
export const TIME_CARD_REASONS = [
  "forgot_clock_in",
  "forgot_clock_out",
  "stayed_late",
  "started_early",
  "left_early",
  "missed_break",
  "clock_error",
  "other",
] as const;
export const TimeCardReason = z.enum(TIME_CARD_REASONS);
export type TimeCardReason = z.infer<typeof TimeCardReason>;
export const TIME_CARD_REASON_LABEL: Record<TimeCardReason, string> = {
  forgot_clock_in: "Forgot to clock in",
  forgot_clock_out: "Forgot to clock out",
  stayed_late: "Stayed late",
  started_early: "Started early",
  left_early: "Left early",
  missed_break: "Break wasn't taken or recorded",
  clock_error: "Clock or app problem",
  other: "Other",
};

export const TIME_CARD_STATUSES = ["pending", "approved", "denied", "withdrawn"] as const;
export type TimeCardStatus = (typeof TIME_CARD_STATUSES)[number];
export const TIME_CARD_STATUS_LABEL: Record<TimeCardStatus, string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  denied: "Not approved",
  withdrawn: "Withdrawn",
};

/** What a Scribe sends. Times are Site-local on the Shift's date; an out time at or before the in time is the next day. */
export const TimeCardCorrectionInput = z.object({
  shiftId: id,
  clockIn: hhmm,
  clockOut: hhmm,
  /** Unpaid break taken, in minutes. */
  breakMinutes: z.number().int().min(0).max(240).default(0),
  reason: TimeCardReason,
  /** Optional detail for the chief. Never patient information. */
  note: patientSafe(z.string().trim().max(300)).optional(),
});
export type TimeCardCorrectionInput = z.input<typeof TimeCardCorrectionInput>;

export const TimeCardDecisionInput = z.object({
  /** Optional word back to the Scribe, e.g. why it was denied. */
  note: patientSafe(z.string().trim().max(300)).optional(),
});

export const TimeCardCorrectionView = z.object({
  id,
  scribeId: id,
  scribeName: z.string(),
  shiftId: id.nullable(),
  providerId: id.nullable(),
  providerName: z.string().nullable(),
  siteName: z.string().nullable(),
  siteTimezone: z.string(),
  /** The Shift's Site-local date. */
  workDate: isoDate,
  /** Scheduled times, Site-local "HH:MM", as they were when sent. */
  scheduledStart: hhmm,
  scheduledEnd: hhmm,
  clockIn: hhmm,
  clockOut: hhmm,
  breakMinutes: z.number(),
  /** Corrected paid hours (out minus in minus break). */
  hours: z.number(),
  reason: TimeCardReason,
  note: z.string().nullable(),
  status: z.enum(TIME_CARD_STATUSES),
  periodStart: isoDate,
  periodEnd: isoDate,
  /** Sent after its pay period's cutoff. */
  late: z.boolean(),
  decidedByName: z.string().nullable(),
  decisionNote: z.string().nullable(),
  decidedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type TimeCardCorrectionView = z.infer<typeof TimeCardCorrectionView>;

/** A past Shift the Scribe can correct. */
export const TimeCardShift = z.object({
  id,
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  workDate: isoDate,
  startsAt: z.string(),
  endsAt: z.string(),
  scheduledStart: hhmm,
  scheduledEnd: hhmm,
  /** In a pay period whose cutoff has passed: a correction would be Late. */
  closed: z.boolean(),
  /** A correction already waiting or approved for this Shift. */
  correctionId: id.nullable(),
  /** Clocked times in the Site's time zone (HH:MM), when the Scribe clocked in or out (PRT10). */
  clockIn: hhmm.nullable().optional(),
  clockOut: hhmm.nullable().optional(),
});
export type TimeCardShift = z.infer<typeof TimeCardShift>;

export const PayPeriodCutoff = z.object({
  start: isoDate,
  end: isoDate,
  /** The cutoff instant (11:59 pm on `end`, org time), ISO. */
  cutoffAt: z.string(),
});
export type PayPeriodCutoff = z.infer<typeof PayPeriodCutoff>;

export const PortalTimeCards = z.object({
  period: PayPeriodCutoff,
  shifts: z.array(TimeCardShift),
  corrections: z.array(TimeCardCorrectionView),
});
export type PortalTimeCards = z.infer<typeof PortalTimeCards>;

/** Settings > Time off > Time card corrections. */
export const TimeCardSettings = z.object({
  /** Days before the cutoff to remind Scribes; 0 = the cutoff day itself. Ale: 2 and 0. */
  reminderDaysBefore: z.array(z.number().int().min(0).max(13)).max(4),
  /** Org-local hour the reminders go out (0-23). */
  reminderHour: z.number().int().min(0).max(23),
});
export type TimeCardSettings = z.infer<typeof TimeCardSettings>;
export const DEFAULT_TIME_CARD_SETTINGS: TimeCardSettings = { reminderDaysBefore: [2, 0], reminderHour: 8 };

/** Shown to the Scribe and the chief on a correction sent after its pay period closed. */
export const LATE_CORRECTION_MESSAGE = "This pay period has closed, so this needs a historical time card correction in Workday.";

/** Cutoff wall-clock time on the pay period's last day. */
export const PAY_PERIOD_CUTOFF_TIME = "23:59";

/** The instant a pay period closes: 11:59 pm (end of that minute) on `end` in `timeZone`. */
export function cutoffAt(end: string, timeZone: string): string {
  return new Date(Date.parse(zonedTimeToUtc(end, PAY_PERIOD_CUTOFF_TIME, timeZone)) + 59_999).toISOString();
}

/** Minutes since midnight of "HH:MM". */
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Paid hours for in/out times and a break; an out time at or before the in time is the next day. */
export function correctedHours(clockIn: string, clockOut: string, breakMinutes = 0): number {
  let span = mins(clockOut) - mins(clockIn);
  if (span <= 0) span += 24 * 60;
  return Math.max(0, Math.round(((span - breakMinutes) / 60) * 100) / 100);
}

/** What's wrong with a correction before it is sent, or null. */
export function checkCorrection(input: { clockIn: string; clockOut: string; breakMinutes?: number }): "break_too_long" | "too_long" | null {
  const span = correctedHours(input.clockIn, input.clockOut, 0) * 60;
  if (span > 18 * 60) return "too_long";
  if ((input.breakMinutes ?? 0) >= span) return "break_too_long";
  return null;
}

/**
 * Which reminder is due at `today` for a pay period ending `end`, given the org-local hour now:
 * the number of days before the cutoff, or null. One per (period, days) pair; dedupe on that.
 */
export function reminderDue(today: string, hour: number, end: string, s: TimeCardSettings): number | null {
  if (hour < s.reminderHour) return null;
  for (const days of s.reminderDaysBefore) if (addDays(end, -days) === today) return days;
  return null;
}

/** "Time card corrections are due tonight at 11:59 pm" and the like, for reminders. */
export function reminderTitle(daysBefore: number, endLabel: string): string {
  if (daysBefore === 0) return "Time card corrections are due tonight at 11:59 pm";
  if (daysBefore === 1) return "Time card corrections are due tomorrow at 11:59 pm";
  return `Time card corrections are due ${endLabel} at 11:59 pm`;
}
