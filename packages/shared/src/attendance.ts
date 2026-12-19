/**
 * Attendance (workstream 7, docs/adr/0019): clock in and out, lateness and no-shows, the
 * payroll timesheet, hours reconciliation and overtime approval. Pure rules shared by the API
 * and the web app. Never patient information (docs/adr/0004).
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";
import { sundayOf } from "./activity";
import { dateFormat } from "./intl";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

// ---------------------------------------------------------------------------
// Settings > Attendance

/**
 * How a clock-in checks where the Scribe is:
 * - tap: one tap, no location asked for.
 * - note_location: the phone's location is checked once; far from the Site is flagged, never refused.
 * - require_location: refused unless within radiusMeters of the Site (Sites without a location are let through).
 * Only the distance to the Site is stored, never the coordinates.
 */
export const CLOCK_IN_MODES = ["tap", "note_location", "require_location"] as const;
export const ClockInMode = z.enum(CLOCK_IN_MODES);
export type ClockInMode = z.infer<typeof ClockInMode>;
export const CLOCK_IN_MODE_LABELS: Record<ClockInMode, string> = {
  tap: "One tap, no location",
  note_location: "Check location, flag if far (never blocks)",
  require_location: "Must be near the site",
};

export const AttendanceSettings = z.object({
  clockInMode: ClockInMode,
  /** How far from the Site still counts as "at the site". */
  radiusMeters: z.number().int().min(50).max(5000),
  /** How early before the Shift a Scribe may clock in. */
  earlyMinutes: z.number().int().min(0).max(240),
  /** Clocking in more than this after the start counts as Late. */
  lateGraceMinutes: z.number().int().min(0).max(120),
  /** No clock-in this long after the start: the Shift shows as Missing and the managers are told. */
  missingAfterMinutes: z.number().int().min(10).max(600),
  /** Reconciliation flags a Shift whose clocked hours differ from the schedule by more than this. */
  reconcileMinutes: z.number().int().min(5).max(240),
  /** On Probation review reminder: how many days after it starts when no date is set. */
  probationDays: z.number().int().min(7).max(365),
  /** Onboarding pipeline: a Scribe in one stage longer than this is flagged as stalled. */
  stalledDays: z.number().int().min(3).max(120),
  /** Clock-ins with no scheduled Shift wait for a manager's approval before they count. */
  freeClockApproval: z.boolean(),
});
export type AttendanceSettings = z.infer<typeof AttendanceSettings>;

export const DEFAULT_ATTENDANCE_SETTINGS: AttendanceSettings = {
  clockInMode: "note_location",
  radiusMeters: 300,
  earlyMinutes: 30,
  lateGraceMinutes: 5,
  missingAfterMinutes: 30,
  reconcileMinutes: 30,
  probationDays: 90,
  stalledDays: 14,
  freeClockApproval: false,
};

// ---------------------------------------------------------------------------
// Time Codes: kinds of clock-in an admin defines (Ale, 2026-12-17)

export const TimeCodeInput = z.object({
  name: patientSafe(z.string().trim().min(1).max(60)),
  /** The matching Workday time code, used as a payroll export column. */
  workdayCode: z.string().trim().max(40).nullable(),
  /** shift: attaches to a scheduled Shift; free: clocked any time (staff meeting, compliance training). */
  kind: z.enum(["shift", "free"]),
  /** Shift codes only: used for Training Shifts instead of regular ones. */
  forTraining: z.boolean(),
  checkLocation: z.boolean(),
  /** Limit to these Providers; [] = any Provider. */
  providerIds: z.array(z.string().min(1)).max(200),
  active: z.boolean(),
});
export type TimeCodeInput = z.infer<typeof TimeCodeInput>;
export interface TimeCode extends TimeCodeInput {
  id: string;
}

export const STARTER_TIME_CODES: TimeCodeInput[] = [
  { name: "Clinic", workdayCode: null, kind: "shift", forTraining: false, checkLocation: true, providerIds: [], active: true },
  { name: "Training", workdayCode: null, kind: "shift", forTraining: true, checkLocation: true, providerIds: [], active: true },
  { name: "Staff meeting", workdayCode: null, kind: "free", forTraining: false, checkLocation: false, providerIds: [], active: true },
  { name: "Compliance training", workdayCode: null, kind: "free", forTraining: false, checkLocation: false, providerIds: [], active: true },
  { name: "Precharting", workdayCode: null, kind: "free", forTraining: false, checkLocation: false, providerIds: [], active: true },
];

/**
 * The code a Shift clock-in uses: the first active shift code for its kind (training or
 * regular) that covers the Provider, preferring one limited to that Provider.
 */
export function timeCodeForShift(codes: readonly TimeCode[], providerId: string, training: boolean): TimeCode | null {
  const fits = codes.filter((c) => c.active && c.kind === "shift" && c.forTraining === training && (!c.providerIds.length || c.providerIds.includes(providerId)));
  return fits.find((c) => c.providerIds.length) ?? fits[0] ?? null;
}

/** Free codes a Scribe may clock in to, optionally for one Provider. */
export function freeTimeCodes(codes: readonly TimeCode[]): TimeCode[] {
  return codes.filter((c) => c.active && c.kind === "free");
}

// ---------------------------------------------------------------------------
// Clock in and out (TIM1) and lateness (TIM2)

export const ATTENDANCE_STATUSES = ["present", "late", "no_show", "excused"] as const;
export const AttendanceStatus = z.enum(ATTENDANCE_STATUSES);
export type AttendanceStatus = z.infer<typeof AttendanceStatus>;
export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus | "missing" | "upcoming" | "working", string> = {
  present: "On time",
  late: "Late",
  no_show: "No-show",
  excused: "Excused",
  missing: "Not clocked in",
  upcoming: "Upcoming",
  working: "Clocked in",
};

/** The phone's position, sent once with a clock tap; the API keeps only the distance. */
export const ClockInput = z.object({
  /** Free clock-ins only: which Time Code, and optionally which Provider. */
  timeCodeId: z.string().min(1).optional(),
  providerId: z.string().min(1).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  /** The phone said no, or has no location: allowed unless the Site requires it. */
  locationUnavailable: z.boolean().optional(),
});
export type ClockInput = z.infer<typeof ClockInput>;

/** A manager marks or corrects attendance for one Shift. */
export const AttendanceMarkInput = z.object({
  status: AttendanceStatus,
  clockInAt: z.string().datetime().nullable().optional(),
  clockOutAt: z.string().datetime().nullable().optional(),
  note: patientSafe(z.string().trim().max(300)).optional(),
});
export type AttendanceMarkInput = z.infer<typeof AttendanceMarkInput>;

/** Great-circle distance in meters (haversine). */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

/** Whole minutes after the start, or 0 when on time. */
export function minutesLate(startsAt: string, clockInAt: string): number {
  return Math.max(0, Math.floor((Date.parse(clockInAt) - Date.parse(startsAt)) / 60_000));
}

/** Late only past the grace minutes. */
export function statusForClockIn(startsAt: string, clockInAt: string, graceMinutes: number): { status: "present" | "late"; lateMinutes: number } {
  const late = minutesLate(startsAt, clockInAt);
  return late > graceMinutes ? { status: "late", lateMinutes: late } : { status: "present", lateMinutes: 0 };
}

/** Whether a Scribe may clock in to a Shift right now: from earlyMinutes before the start until it ends. */
export function canClockIn(shift: { startsAt: string; endsAt: string }, now: number, earlyMinutes: number): boolean {
  return now >= Date.parse(shift.startsAt) - earlyMinutes * 60_000 && now < Date.parse(shift.endsAt);
}

/**
 * What the Attendance page shows for a Shift: the stored status when there is one, otherwise
 * Upcoming, Clocked in, or Not clocked in once missingAfterMinutes have passed.
 */
export function attendanceState(
  shift: { startsAt: string; endsAt: string },
  record: { status: AttendanceStatus | null; clockInAt: string | null; clockOutAt: string | null } | null,
  now: number,
  missingAfterMinutes: number,
): AttendanceStatus | "missing" | "upcoming" | "working" {
  if (record?.status === "no_show" || record?.status === "excused") return record.status;
  if (record?.clockInAt && !record.clockOutAt && now < Date.parse(shift.endsAt) + 4 * 3_600_000) return "working";
  if (record?.status) return record.status;
  if (now < Date.parse(shift.startsAt) + missingAfterMinutes * 60_000) return "upcoming";
  return "missing";
}

/** Clock-in card in the portal. */
export interface PortalClockShift {
  shiftId: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  providerName: string;
  siteName: string;
  clockInAt: string | null;
  clockOutAt: string | null;
  status: AttendanceStatus | null;
  /** The Site has a location saved, so the phone's location is asked for. */
  siteHasLocation: boolean;
  timeCodeName: string | null;
  /** TIM7: clocking in now is earlier than the window and will be flagged for a manager. */
  earlyFlag?: boolean;
}
/** An open or recent free clock-in (no Shift). */
export interface PortalFreeClock {
  id: string;
  timeCodeName: string;
  providerName: string | null;
  clockInAt: string;
  clockOutAt: string | null;
  approval: "pending" | "approved" | "denied" | null;
}
export interface PortalClock {
  mode: ClockInMode;
  shifts: PortalClockShift[];
  /** Codes the Scribe can clock in to without a Shift. */
  freeCodes: { id: string; name: string; providerIds: string[] }[];
  /** Providers the Scribe works with, for codes limited to some Providers. */
  providers: { id: string; name: string }[];
  free: PortalFreeClock[];
}

/** A free clock-in waiting for (or given) a manager's approval. */
export interface FreeClockView {
  id: string;
  scribeId: string;
  scribeName: string;
  timeCodeName: string;
  providerName: string | null;
  workDate: string;
  clockInAt: string;
  clockOutAt: string | null;
  hours: number;
  approval: "pending" | "approved" | "denied" | null;
}

export const FreeClockDecisionInput = z.object({ approve: z.boolean() });

/** One row on the Attendance page (Today and history). */
export interface AttendanceRow {
  shiftId: string;
  scribeId: string;
  scribeName: string;
  providerName: string;
  siteName: string;
  timezone: string;
  startsAt: string;
  endsAt: string;
  state: AttendanceStatus | "missing" | "upcoming" | "working";
  clockInAt: string | null;
  clockOutAt: string | null;
  lateMinutes: number;
  /** Meters from the Site at clock-in, when the location was checked. */
  distanceMeters: number | null;
  farFromSite: boolean;
  note: string | null;
  /** TIM7: clocked in this many minutes before the start, earlier than the window (flagged). */
  earlyMinutes?: number;
}

/** Lateness and no-shows per Scribe over a range (reliability as a fact). */
export interface ReliabilityRow {
  scribeId: string;
  scribeName: string;
  shifts: number;
  late: number;
  noShows: number;
  avgLateMinutes: number;
}

// ---------------------------------------------------------------------------
// Timesheet export (TIM3) and reconciliation (TIM5)

/** Where a line's hours came from, in order of trust. */
export const HOURS_SOURCES = ["correction", "manager", "clock", "scheduled", "none"] as const;
export type HoursSource = (typeof HOURS_SOURCES)[number];
export const HOURS_SOURCE_LABELS: Record<HoursSource, string> = {
  correction: "Approved time card correction",
  manager: "Set by a manager",
  clock: "Clocked",
  scheduled: "Scheduled (no clock-in)",
  none: "Not worked",
};

/** One Shift's facts going into the timesheet. Times are UTC ISO. */
export interface TimesheetInput {
  /** The Shift, or the free clock-in's record id prefixed "free:". */
  shiftId: string;
  timeCode: string | null;
  workdayCode: string | null;
  scribeId: string;
  scribeName: string;
  employeeId: string | null;
  providerName: string;
  siteName: string;
  timezone: string;
  /** Site-local date of the start. */
  date: string;
  startsAt: string;
  endsAt: string;
  clockInAt: string | null;
  clockOutAt: string | null;
  status: AttendanceStatus | null;
  /** A manager set the times (status present/late with times). */
  manager: boolean;
  lateMinutes: number;
  /** An approved time card correction for this Shift, in hours (break taken off). */
  correctedHours: number | null;
  correctedIn: string | null;
  correctedOut: string | null;
}

export interface TimesheetLine extends TimesheetInput {
  scheduledHours: number;
  hours: number;
  overtimeHours: number;
  source: HoursSource;
  /** Clocked or corrected hours minus scheduled hours. */
  differenceMinutes: number;
  /** TIM4: the pay holiday on this line's date, and whether it's a Saturday or Sunday. */
  holiday?: string | null;
  weekend?: boolean;
}

const hoursBetween = (a: string, b: string) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 3_600_000);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The hours a line pays and where they came from. A no-show pays nothing; excused pays nothing. */
export function lineHours(i: TimesheetInput): { hours: number; source: HoursSource } {
  if (i.status === "no_show" || i.status === "excused") return { hours: 0, source: "none" };
  if (i.correctedHours != null) return { hours: round2(i.correctedHours), source: "correction" };
  if (i.clockInAt && i.clockOutAt) return { hours: round2(hoursBetween(i.clockInAt, i.clockOutAt)), source: i.manager ? "manager" : "clock" };
  return { hours: round2(hoursBetween(i.startsAt, i.endsAt)), source: "scheduled" };
}

/**
 * Builds timesheet lines, sorted by Scribe then start, with weekly overtime: hours past
 * weeklyLimit in a Sunday-to-Saturday week go to overtime, in the order they were worked.
 */
export function buildTimesheet(inputs: readonly TimesheetInput[], weeklyLimit: number): TimesheetLine[] {
  const sorted = [...inputs].sort((a, b) => a.scribeName.localeCompare(b.scribeName) || a.scribeId.localeCompare(b.scribeId) || a.startsAt.localeCompare(b.startsAt));
  const weekTotals = new Map<string, number>();
  return sorted.map((i) => {
    const { hours, source } = lineHours(i);
    const scheduledHours = round2(hoursBetween(i.startsAt, i.endsAt));
    const key = `${i.scribeId}|${sundayOf(i.date)}`;
    const before = weekTotals.get(key) ?? 0;
    const after = before + hours;
    weekTotals.set(key, after);
    const overtimeHours = round2(Math.max(0, after - Math.max(before, weeklyLimit)));
    const differenceMinutes = source === "scheduled" || source === "none" ? 0 : Math.round((hours - scheduledHours) * 60);
    return { ...i, scheduledHours, hours, overtimeHours, source, differenceMinutes };
  });
}

/** Totals per Scribe for the timesheet summary. */
export interface TimesheetTotal {
  scribeId: string;
  scribeName: string;
  employeeId: string | null;
  shifts: number;
  scheduledHours: number;
  hours: number;
  overtimeHours: number;
  /** Lines paid from the schedule because nobody clocked in. */
  unclocked: number;
  /** TIM4: hours worked on pay holidays and on weekends. */
  holidayHours?: number;
  weekendHours?: number;
}

export function timesheetTotals(lines: readonly TimesheetLine[]): TimesheetTotal[] {
  const m = new Map<string, TimesheetTotal>();
  for (const l of lines) {
    const t = m.get(l.scribeId) ?? { scribeId: l.scribeId, scribeName: l.scribeName, employeeId: l.employeeId, shifts: 0, scheduledHours: 0, hours: 0, overtimeHours: 0, unclocked: 0 };
    t.shifts += 1;
    t.scheduledHours = round2(t.scheduledHours + l.scheduledHours);
    t.hours = round2(t.hours + l.hours);
    t.overtimeHours = round2(t.overtimeHours + l.overtimeHours);
    if (l.source === "scheduled") t.unclocked += 1;
    if (l.holiday) t.holidayHours = round2((t.holidayHours ?? 0) + l.hours);
    if (l.weekend) t.weekendHours = round2((t.weekendHours ?? 0) + l.hours);
    m.set(l.scribeId, t);
  }
  return [...m.values()];
}

/** Payroll columns (Ale may send a Workday sample to match; until then, this standard set). */
export const TIMESHEET_COLUMNS = [
  "Employee name",
  "Employee ID",
  "Date",
  "Site",
  "Provider",
  "Time code",
  "Workday code",
  "Scheduled start",
  "Scheduled end",
  "Clock in",
  "Clock out",
  "Hours",
  "Overtime hours",
  "Late minutes",
  "Status",
  "Source",
  "Holiday",
  "Weekend",
] as const;

/** "HH:MM" in the Site's timezone. */
export function clockTime(iso: string | null, tz: string): string {
  if (!iso) return "";
  return dateFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

export function timesheetRows(lines: readonly TimesheetLine[]): (string | number)[][] {
  return lines.map((l) => [
    l.scribeName,
    l.employeeId ?? "",
    l.date,
    l.siteName,
    l.providerName,
    l.timeCode ?? "",
    l.workdayCode ?? "",
    l.shiftId.startsWith("free:") ? "" : clockTime(l.startsAt, l.timezone),
    l.shiftId.startsWith("free:") ? "" : clockTime(l.endsAt, l.timezone),
    l.source === "correction" ? (l.correctedIn ?? "") : clockTime(l.clockInAt, l.timezone),
    l.source === "correction" ? (l.correctedOut ?? "") : clockTime(l.clockOutAt, l.timezone),
    l.hours,
    l.overtimeHours,
    l.lateMinutes,
    l.status ? ATTENDANCE_STATUS_LABELS[l.status] : l.source === "scheduled" ? "Not clocked in" : "",
    HOURS_SOURCE_LABELS[l.source],
    l.holiday ?? "",
    l.weekend ? "Yes" : "",
  ]);
}

export interface Timesheet {
  period: { start: string; end: string };
  weeklyLimit: number;
  lines: TimesheetLine[];
  totals: TimesheetTotal[];
  /** Approved time card corrections were read (false until that feature is on this server). */
  correctionsIncluded: boolean;
}

export const TimesheetQuery = z.object({ start: isoDate.optional(), end: isoDate.optional() });

/** Reconciliation (TIM5): Shifts whose clocked hours differ from the schedule by more than `minutes`, or that nobody clocked. */
export function reconcile(lines: readonly TimesheetLine[], minutes: number): TimesheetLine[] {
  // Clock-ins with no Shift count at once and are listed here for review (Ale, 2026-12-17).
  return lines.filter((l) => l.source === "scheduled" || l.shiftId.startsWith("free:") || Math.abs(l.differenceMinutes) > minutes);
}

// ---------------------------------------------------------------------------
// Overtime approval (TIM4)

export const OVERTIME_APPROVAL_STATUSES = ["pending", "approved", "denied"] as const;
export type OvertimeApprovalStatus = (typeof OVERTIME_APPROVAL_STATUSES)[number];

export interface OvertimeApprovalView {
  id: string;
  shiftId: string;
  scribeId: string;
  scribeName: string;
  shiftLabel: string;
  startsAt: string;
  /** The overtime warnings at the time, e.g. "44 hours that week (limit 40)". */
  reason: string;
  status: OvertimeApprovalStatus;
  requestedByName: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export const OvertimeDecisionInput = z.object({ approve: z.boolean() });
