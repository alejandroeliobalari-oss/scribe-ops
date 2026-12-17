/**
 * Time off, attendance and payroll, round two (workstream 4, docs/adr/0028): advance-notice
 * reminders (OFF3), the Leave of Absence hand-off (OFF4), missing clock-out nudges (TIM2), the
 * pay period close checklist (TIM3), holiday and weekend hours (TIM4), attendance points (TIM5)
 * and the early clock-in guard (TIM7). Pure rules shared by the API and the web app.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";
import { addDays, weekdayOf } from "./schedule";
import { addMonths } from "./time-off";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

// ---------------------------------------------------------------------------
// Settings > Time off: planning (OFF3, OFF4)

export const TimeOffPlanning = z.object({
  /** OFF3: remind Scribes this many days before the last day a busy date still counts as Advance; 0 = off. */
  advanceReminderDays: z.number().int().min(0).max(30),
  /** OFF4: the Workday steps a Scribe sees when they send a leave notice, one per line. */
  leaveSteps: patientSafe(z.string().trim().min(1).max(1500)),
});
export type TimeOffPlanning = z.infer<typeof TimeOffPlanning>;

/**
 * The last day a request for `busyDate` still counts as Advance: the latest day D with
 * addMonths(D, months) <= busyDate.
 */
export function lastAdvanceDay(busyDate: string, months: number): string {
  let d = addMonths(busyDate, -months);
  // addMonths clamps month ends (Mar 31 - 1 month = Feb 28), so step forward while it still fits.
  while (addMonths(addDays(d, 1), months) <= busyDate) d = addDays(d, 1);
  while (addMonths(d, months) > busyDate) d = addDays(d, -1);
  return d;
}

export interface BusyDate {
  /** "holiday:<id>" or "blackout:<id>", for the reminder's dedupe key. */
  key: string;
  kind: "holiday" | "blackout";
  label: string;
  startDate: string;
  endDate: string;
}

/**
 * Busy dates whose reminder is due today (OFF3): from `leadDays` before the last Advance day
 * until that day, so a missed daily run still sends it (notify()'s dedupe key sends it once).
 */
export function advanceRemindersDue(busy: readonly BusyDate[], today: string, months: number, leadDays: number): (BusyDate & { askBy: string })[] {
  if (leadDays <= 0) return [];
  return busy
    .map((b) => ({ ...b, askBy: lastAdvanceDay(b.startDate, months) }))
    .filter((b) => today >= addDays(b.askBy, -leadDays) && today <= b.askBy);
}

// ---------------------------------------------------------------------------
// Settings > Attendance, round two (TIM2, TIM5, TIM7)

/** TIM7: what happens when a Scribe clocks in earlier than the early window allows. */
export const EARLY_CLOCK_IN_RULES = ["block", "flag"] as const;
export const EarlyClockInRule = z.enum(EARLY_CLOCK_IN_RULES);
export type EarlyClockInRule = z.infer<typeof EarlyClockInRule>;
export const EARLY_CLOCK_IN_LABELS: Record<EarlyClockInRule, string> = {
  block: "Block: they can't clock in until the window opens",
  flag: "Allow, but flag it for a manager to review",
};
/** In "flag" mode a Scribe can still never clock in more than this before the Shift. */
export const EARLY_CLOCK_IN_HARD_LIMIT_MINUTES = 240;

export const AttendancePolicy = z.object({
  /** TIM7: earlier than Settings > Attendance "early minutes": block it, or allow and flag it. */
  earlyClockIn: EarlyClockInRule,
  /** TIM2: ask the Scribe this long after the Shift ends if they forgot to clock out. */
  clockOutNudgeMinutes: z.number().int().min(10).max(240),
  /** TIM5: attendance points are optional; off by default. */
  pointsEnabled: z.boolean(),
  /** TIM5: points per occurrence. 0 = that kind doesn't count. */
  pointsLate: z.number().min(0).max(10),
  pointsNoShow: z.number().min(0).max(10),
  pointsCallOut: z.number().min(0).max(10),
  /** TIM5: an occurrence stops counting after this many months. */
  pointsRollOffMonths: z.number().int().min(1).max(24),
  /** TIM5: tell the Scribe's managers when their total reaches this; 0 = never. */
  pointsAlertAt: z.number().min(0).max(100),
});
export type AttendancePolicy = z.infer<typeof AttendancePolicy>;
export const DEFAULT_ATTENDANCE_POLICY: AttendancePolicy = {
  earlyClockIn: "block",
  clockOutNudgeMinutes: 30,
  pointsEnabled: false,
  pointsLate: 0.5,
  pointsNoShow: 2,
  pointsCallOut: 1,
  pointsRollOffMonths: 12,
  pointsAlertAt: 6,
};

/** TIM7: whole minutes before the start, or 0. */
export function minutesEarly(startsAt: string, clockInAt: string): number {
  return Math.max(0, Math.floor((Date.parse(startsAt) - Date.parse(clockInAt)) / 60_000));
}

/**
 * TIM7: whether a clock-in now is allowed and whether it's flagged as early.
 * - Inside the window (earlyMinutes before the start, or later): allowed, not flagged.
 * - Earlier, "block": refused. "flag": allowed up to the hard limit, flagged.
 */
export function earlyClockIn(startsAt: string, now: number, earlyMinutes: number, rule: EarlyClockInRule): { ok: boolean; flagged: boolean; minutesEarly: number } {
  const early = minutesEarly(startsAt, new Date(now).toISOString());
  if (early <= earlyMinutes) return { ok: true, flagged: false, minutesEarly: early };
  if (rule === "flag" && early <= EARLY_CLOCK_IN_HARD_LIMIT_MINUTES) return { ok: true, flagged: true, minutesEarly: early };
  return { ok: false, flagged: false, minutesEarly: early };
}

// ---------------------------------------------------------------------------
// Pay holidays and weekends (TIM4)

export const PayHolidayInput = z.object({ date: isoDate, name: patientSafe(z.string().trim().min(1).max(60)) });
export type PayHolidayInput = z.infer<typeof PayHolidayInput>;
export interface PayHoliday extends PayHolidayInput {
  id: string;
}

/** Saturday or Sunday. */
export const isWeekend = (date: string) => {
  const w = weekdayOf(date);
  return w === 0 || w === 6;
};

/** The nth weekday (0 = Sunday) of a month; n = -1 for the last one. */
function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const pad = (x: number) => String(x).padStart(2, "0");
  if (n > 0) {
    const first = `${year}-${pad(month)}-01`;
    return addDays(first, ((weekday - weekdayOf(first) + 7) % 7) + (n - 1) * 7);
  }
  const last = addDays(`${month === 12 ? year + 1 : year}-${pad(month === 12 ? 1 : month + 1)}-01`, -1);
  return addDays(last, -((weekdayOf(last) - weekday + 7) % 7));
}

/** US federal holidays for a year (observed dates are not shifted): a starter list Settings can edit. */
export function usFederalHolidays(year: number): PayHolidayInput[] {
  return [
    { date: `${year}-01-01`, name: "New Year's Day" },
    { date: nthWeekday(year, 1, 1, 3), name: "Martin Luther King Jr. Day" },
    { date: nthWeekday(year, 2, 1, 3), name: "Presidents' Day" },
    { date: nthWeekday(year, 5, 1, -1), name: "Memorial Day" },
    { date: `${year}-06-19`, name: "Juneteenth" },
    { date: `${year}-07-04`, name: "Independence Day" },
    { date: nthWeekday(year, 9, 1, 1), name: "Labor Day" },
    { date: nthWeekday(year, 10, 1, 2), name: "Columbus Day" },
    { date: `${year}-11-11`, name: "Veterans Day" },
    { date: nthWeekday(year, 11, 4, 4), name: "Thanksgiving" },
    { date: `${year}-12-25`, name: "Christmas Day" },
  ];
}

/** Totals of hours worked on holidays and weekends, per Scribe (TIM4). */
export interface SpecialHours {
  holidayHours: number;
  weekendHours: number;
}

// ---------------------------------------------------------------------------
// Attendance points (TIM5)

export const POINT_KINDS = ["late", "no_show", "call_out"] as const;
export type PointKind = (typeof POINT_KINDS)[number];
export const POINT_KIND_LABELS: Record<PointKind, string> = { late: "Late", no_show: "No-show", call_out: "Call-out" };

export interface PointOccurrence {
  kind: PointKind;
  /** Site-local date. */
  date: string;
  /** What it was about, e.g. "Dr. Lin · North Clinic". */
  label: string;
}
export interface PointLine extends PointOccurrence {
  points: number;
  /** The day it stops counting. */
  rollsOffOn: string;
}
export interface ScribePoints {
  scribeId: string;
  scribeName: string;
  total: number;
  lines: PointLine[];
  /** Reached Settings' alert level. */
  overLimit: boolean;
}

export function pointsFor(kind: PointKind, p: AttendancePolicy): number {
  return kind === "late" ? p.pointsLate : kind === "no_show" ? p.pointsNoShow : p.pointsCallOut;
}

/** Points still counting today: occurrences within the roll-off months, worth more than 0. */
export function scribePoints(scribe: { scribeId: string; scribeName: string }, occurrences: readonly PointOccurrence[], p: AttendancePolicy, today: string): ScribePoints {
  const lines = occurrences
    .map((o) => ({ ...o, points: pointsFor(o.kind, p), rollsOffOn: addMonths(o.date, p.pointsRollOffMonths) }))
    .filter((l) => l.points > 0 && l.date <= today && l.rollsOffOn > today)
    .sort((a, b) => b.date.localeCompare(a.date));
  const total = Math.round(lines.reduce((s, l) => s + l.points, 0) * 100) / 100;
  return { ...scribe, total, lines, overLimit: p.pointsAlertAt > 0 && total >= p.pointsAlertAt };
}

// ---------------------------------------------------------------------------
// Pay period close checklist (TIM3)

export interface CloseChecklistGroup {
  /** The Chief Scribe this group belongs to; null = Providers with no Chief Scribe (senior roles). */
  userId: string | null;
  name: string;
  divisions: string[];
  correctionsWaiting: number;
  /** Past Shifts with no clock-in, or clocked in but never out (no-shows and excused don't count). */
  missingPunches: number;
  overtimeToApprove: number;
  /** Free clock-ins waiting for approval (org-wide, senior roles' group only). */
  freeClocksWaiting: number;
  signedOffAt: string | null;
  signedOffBy: string | null;
}
export interface CloseChecklist {
  period: { start: string; end: string; cutoffAt: string };
  groups: CloseChecklistGroup[];
}
export const closeItems = (g: Pick<CloseChecklistGroup, "correctionsWaiting" | "missingPunches" | "overtimeToApprove" | "freeClocksWaiting">) =>
  g.correctionsWaiting + g.missingPunches + g.overtimeToApprove + g.freeClocksWaiting;
export const SignOffInput = z.object({ periodEnd: isoDate, signed: z.boolean() });

/** A missing punch to fix, for the checklist's details. */
export interface MissingPunch {
  shiftId: string;
  scribeName: string;
  providerName: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  problem: "no_clock_in" | "no_clock_out";
}
