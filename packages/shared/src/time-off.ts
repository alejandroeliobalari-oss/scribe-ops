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
/** How a request is handled: Advance, Short Notice, or a Call-out (starts today or tomorrow by default). */
export type TimeOffKind = TimeOffNotice | "call_out";
export const TIME_OFF_KIND_LABEL: Record<TimeOffKind, string> = {
  advance: "Advance notice",
  short: "Short notice",
  call_out: "Call-out",
};
export type TimeOffStatus = "finding_coverage" | "approved" | "withdrawn" | "denied";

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

export type TimeOffProblem = "end_before_start" | "in_the_past" | "loa_required";

export function checkTimeOff(input: { startDate: string; endDate: string }, today: string): TimeOffProblem | null {
  if (input.endDate < input.startDate) return "end_before_start";
  if (input.startDate < today) return "in_the_past";
  if (daysInclusive(input.startDate, input.endDate) >= TIME_OFF_MAX_DAYS) return "loa_required";
  return null;
}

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

export const TimeOffInput = z.object({
  startDate: isoDate,
  endDate: isoDate,
  /** Optional short reason. Never health details (docs/adr/0004). */
  reason: patientSafe(z.string().trim().max(300)).optional(),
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
  notice: z.enum(["advance", "short", "call_out"]),
  status: z.enum(["finding_coverage", "approved", "withdrawn", "denied"]),
  reason: z.string().nullable(),
  createdAt: z.string(),
  shifts: z.array(TimeOffShift),
});
export type TimeOffView = z.infer<typeof TimeOffView>;

export const covered = (t: Pick<TimeOffView, "shifts">) => t.shifts.filter((s) => s.coveredBy).length;

export const TIME_OFF_STATUS_LABEL: Record<TimeOffStatus, string> = {
  finding_coverage: "Finding coverage",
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
