/**
 * Time Off Requests (docs/adr/0012, Ale 2026-12-17). Pure rules shared by web, api and the
 * future phone apps.
 *
 * - A request covers fewer than 30 days; 30 or more is a Leave of Absence, requested in Workday.
 * - At least 2 calendar months' notice (Advance): approved at once; the Shifts open and the
 *   Provider's Chief Scribe is responsible for coverage.
 * - Less notice (Short Notice, same-day call-outs included): the Scribe Posts the Shifts and
 *   finds coverage; each pickup is a handoff with no manager approval, and the request is
 *   approved once every Shift is covered.
 */
import { patientSafe } from "./patient-info";
import { z } from "zod";
import { addDays } from "./schedule";
import { formatIncentive } from "./domain";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** A request must cover fewer than this many days (Ale: "less than 30 days total", per request). */
export const TIME_OFF_MAX_DAYS = 30;
export const ADVANCE_NOTICE_MONTHS = 2;
export const LOA_MESSAGE = "Time off of 30 days or more is a leave of absence. Please complete a LOA request in Workday.";

export type TimeOffNotice = "advance" | "short";
/**
 * How a request is handled: Advance, Short Notice, a Call-out (starts today or tomorrow by
 * default), or a Leave of Absence (30 days or more, decided in Workday; OFF4, workstream 4).
 */
export type TimeOffKind = TimeOffNotice | "call_out" | "leave";
export const TIME_OFF_KIND_LABEL: Record<TimeOffKind, string> = {
  advance: "Advance notice",
  short: "Short notice",
  call_out: "Call-out",
  leave: "Leave of absence",
};
/** pending_leave: a Leave of Absence waiting for Workday; its Shifts are marked Pending leave. */
export type TimeOffStatus = "finding_coverage" | "pending_leave" | "approved" | "withdrawn" | "denied";

/** Inclusive number of days from start to end. */
export function daysInclusive(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}

/** The same day N calendar months later, clamped to the month's end (Dec 31 + 2 months = Feb 28/29). */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** Advance when the first day off is at least 2 calendar months from today. */
export function timeOffNotice(startDate: string, today: string, months: number = ADVANCE_NOTICE_MONTHS): TimeOffNotice {
  return startDate >= addMonths(today, months) ? "advance" : "short";
}

/**
 * Planned versus last-minute (OFF2): a Short Notice request starting within the Call-out
 * window is a Call-out. Call-outs follow the Short Notice coverage rules (Ale), but skip
 * blackout dates, can't be denied, and the Chief Scribe is told at once to help cover.
 */
export function timeOffKind(
  startDate: string,
  today: string,
  rules: { advanceNoticeMonths: number; callOutDays: number } = { advanceNoticeMonths: ADVANCE_NOTICE_MONTHS, callOutDays: 1 },
): TimeOffKind {
  if (timeOffNotice(startDate, today, rules.advanceNoticeMonths) === "advance") return "advance";
  return startDate <= addDays(today, rules.callOutDays) ? "call_out" : "short";
}

export type TimeOffProblem = "end_before_start" | "in_the_past" | "loa_required" | "not_a_leave" | "partial_needs_one_day" | "bad_times";

/** Longest Leave of Absence Roster tracks (a year); longer ones are handled in Workday only. */
export const LEAVE_MAX_DAYS = 366;

export function checkTimeOff(
  input: { startDate: string; endDate: string; startTime?: string | null; endTime?: string | null; leave?: boolean },
  today: string,
): TimeOffProblem | null {
  if (input.endDate < input.startDate) return "end_before_start";
  if (input.startDate < today) return "in_the_past";
  const days = daysInclusive(input.startDate, input.endDate);
  if (input.leave) return days < TIME_OFF_MAX_DAYS || days > LEAVE_MAX_DAYS ? "not_a_leave" : null;
  if (days >= TIME_OFF_MAX_DAYS) return "loa_required";
  if (input.startTime || input.endTime) {
    if (input.startDate !== input.endDate) return "partial_needs_one_day";
    if (!input.startTime || !input.endTime || input.endTime <= input.startTime) return "bad_times";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Partial-day time off (OFF2, workstream 4)

/**
 * The part of a Shift a partial-day request takes: the overlap of the Shift with the request's
 * [startTime, endTime) on its Site-local day. null when they don't overlap; the whole Shift when
 * the request covers it.
 */
export function partialOverlap(
  shift: { startsAt: string; endsAt: string },
  window: { startsAt: string; endsAt: string },
): { startsAt: string; endsAt: string; whole: boolean } | null {
  const s = Math.max(Date.parse(shift.startsAt), Date.parse(window.startsAt));
  const e = Math.min(Date.parse(shift.endsAt), Date.parse(window.endsAt));
  if (e <= s) return null;
  const whole = s === Date.parse(shift.startsAt) && e === Date.parse(shift.endsAt);
  return { startsAt: new Date(s).toISOString(), endsAt: new Date(e).toISOString(), whole };
}

/** "9:00 to 12:30" from "09:00" and "12:30". */
export function describeTimes(startTime: string | null | undefined, endTime: string | null | undefined): string | null {
  if (!startTime || !endTime) return null;
  const f = (t: string) => t.replace(/^0(\d)/, "$1");
  return `${f(startTime)} to ${f(endTime)}`;
}

// ---------------------------------------------------------------------------
// Optional reason categories (OFF5, workstream 4): for reports only, never shown to colleagues.

export const TIME_OFF_REASON_CATEGORIES = ["vacation", "illness", "family", "appointment", "school", "religious", "other"] as const;
export const TimeOffReasonCategory = z.enum(TIME_OFF_REASON_CATEGORIES);
export type TimeOffReasonCategory = z.infer<typeof TimeOffReasonCategory>;
export const TIME_OFF_REASON_CATEGORY_LABEL: Record<TimeOffReasonCategory, string> = {
  vacation: "Vacation",
  illness: "Sick",
  family: "Family",
  appointment: "Appointment",
  school: "School or exams",
  religious: "Religious observance",
  other: "Other",
};
/** One row of the reasons report: requests and days off by category, per month. */
export interface TimeOffReasonRow {
  month: string;
  category: TimeOffReasonCategory | "none";
  requests: number;
  days: number;
}

// ---------------------------------------------------------------------------
// Leave of Absence hand-off (OFF4, workstream 4)

/** Shown to the Scribe when they send a leave notice; editable in Settings > Time off. */
export const DEFAULT_LEAVE_STEPS = [
  "Request the leave in Workday: Absence, then Request Leave of Absence.",
  "Choose the leave type and your first and last day, and add any documents HR asks for.",
  "Submit it. HR or your manager will follow up in Workday.",
  "Tell your Chief Scribe and the providers you work with.",
].join("\n");
export const LeaveDecisionInput = z.object({ approved: z.boolean() });

/** What the Scribe tells whoever covers one Shift (Short Notice only). */
export const CoverageDetails = z.object({
  shiftId: id,
  precharted: z.boolean().optional(),
  /** Paid by the Scribe personally, not the company. */
  personalIncentiveCents: z.number().int().min(1).max(100_000).nullable().optional(),
  /** Notes for the coverer, e.g. about the Provider. Never patient information (docs/adr/0004). */
  note: patientSafe(z.string().trim().max(300)).optional(),
});
export type CoverageDetails = z.infer<typeof CoverageDetails>;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "HH:MM");

export const TimeOffInput = z.object({
  startDate: isoDate,
  endDate: isoDate,
  /** Partial day (OFF2): one day only, from startTime to endTime in each Site's local time. */
  startTime: hhmm.nullable().optional(),
  endTime: hhmm.nullable().optional(),
  /** Optional short reason. Never health details (docs/adr/0004). */
  reason: patientSafe(z.string().trim().max(300)).optional(),
  /** Optional category for reports (OFF5); never shown to other Scribes. */
  reasonCategory: TimeOffReasonCategory.nullable().optional(),
  /** A Leave of Absence (30+ days, OFF4): recorded and handed to Workday, not approved here. */
  leave: z.boolean().optional(),
  shifts: z.array(CoverageDetails).max(60).default([]),
});
export type TimeOffInput = z.infer<typeof TimeOffInput>;

export const TimeOffShift = z.object({
  id,
  providerId: id,
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  /** Who took it; null while it still needs coverage. */
  coveredBy: z.string().nullable(),
  coveredById: z.string().nullable().optional(),
  /** Advance: the Chief Scribe finding coverage. */
  coverageOwner: z.string().nullable(),
});
export type TimeOffShift = z.infer<typeof TimeOffShift>;

export const TimeOffView = z.object({
  id,
  scribeId: id,
  scribeName: z.string(),
  startDate: isoDate,
  endDate: isoDate,
  notice: z.enum(["advance", "short", "call_out", "leave"]),
  status: z.enum(["finding_coverage", "pending_leave", "approved", "withdrawn", "denied"]),
  reason: z.string().nullable(),
  /** Partial day (OFF2): "HH:MM" in Site-local time; null for whole days. */
  startTime: z.string().nullable().optional(),
  endTime: z.string().nullable().optional(),
  /** Only on the Scribe's own requests (OFF5). */
  reasonCategory: TimeOffReasonCategory.nullable().optional(),
  createdAt: z.string(),
  shifts: z.array(TimeOffShift),
  /** A manager tapped OK on a Short Notice request still finding coverage (COM2, docs/adr/0033). */
  okayed: z.boolean().optional(),
});
export type TimeOffView = z.infer<typeof TimeOffView>;

export const covered = (t: Pick<TimeOffView, "shifts">) => t.shifts.filter((s) => s.coveredBy).length;

export const TIME_OFF_STATUS_LABEL: Record<TimeOffStatus, string> = {
  finding_coverage: "Finding coverage",
  pending_leave: "Waiting for Workday",
  approved: "Approved",
  withdrawn: "Withdrawn",
  denied: "Denied",
};

/** "Personal +$20 from Sam": clearly the Scribe's own money, not a company bonus. */
export function describePersonalIncentive(cents: number | null | undefined, from?: string | null): string | null {
  if (!cents) return null;
  return `${formatIncentive(cents)} paid personally${from ? ` by ${from}` : ""}`;
}

export const GENDER_PREFERENCE_LABEL = { female: "Prefers a female scribe", male: "Prefers a male scribe" } as const;
export type GenderPreference = keyof typeof GENDER_PREFERENCE_LABEL;
export const GenderPreference = z.enum(["female", "male"]);

export function nextDay(date: string): string {
  return addDays(date, 1);
}
