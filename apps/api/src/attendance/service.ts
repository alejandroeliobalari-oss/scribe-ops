/**
 * Attendance (workstream 7, docs/adr/0019): settings, clock in/out, the Attendance list,
 * the payroll timesheet and reliability. Rules live in @scribe-ops/shared (attendance.ts).
 */
import { and, asc, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import {
  DEFAULT_ATTENDANCE_SETTINGS,
  EARLY_CLOCK_IN_HARD_LIMIT_MINUTES,
  earlyClockIn,
  isWeekend,
  STARTER_TIME_CODES,
  attendanceState,
  timeCodeForShift,
  buildTimesheet,
  distanceMeters,
  localDate,
  payPeriodOf,
  statusForClockIn,
  timesheetTotals,
  type AttendanceRow,
  type AttendanceSettings,
  type ClockInput,
  type FreeClockView,
  type PortalClock,
  type TimeCode,
  type ReliabilityRow,
  type Timesheet,
  type TimesheetInput,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import { dateIn } from "../assistant/util";
import { getTimeOffRules } from "../portal/rules";
import { getScheduleSettings } from "../shifts/warnings";
import { getAttendancePolicy, listPayHolidays } from "../payroll/service";
import { orgZone } from "../org-zone";

const { shifts, sites, providers, scribes, attendanceRecords: ar } = schema;
const DAY_MS = 86_400_000;

export async function getAttendanceSettings(d: DB, orgId: string): Promise<AttendanceSettings> {
  const row = await d.select().from(schema.attendanceSettings).where(eq(schema.attendanceSettings.orgId, orgId)).get();
  if (!row) return DEFAULT_ATTENDANCE_SETTINGS;
  const { orgId: _o, requirementsSeeded: _r, timeCodesSeeded: _t, ...rest } = row;
  return rest;
}

export async function saveAttendanceSettings(d: DB, orgId: string, s: AttendanceSettings): Promise<void> {
  await d.insert(schema.attendanceSettings).values({ orgId, ...s }).onConflictDoUpdate({ target: schema.attendanceSettings.orgId, set: s });
}

// ---- Time Codes ---------------------------------------------------------------

const tc = schema.timeCodes;

/** The org's Time Codes; the starter list is added once, the first time they're read. */
export async function listTimeCodes(d: DB, orgId: string): Promise<TimeCode[]> {
  const read = () => d.select().from(tc).where(eq(tc.orgId, orgId)).orderBy(asc(tc.sortOrder), asc(tc.name));
  let rows = await read();
  if (!rows.length) {
    const flags = await d.select({ seeded: schema.attendanceSettings.timeCodesSeeded }).from(schema.attendanceSettings).where(eq(schema.attendanceSettings.orgId, orgId)).get();
    if (!flags?.seeded) {
      await d.insert(tc).values(STARTER_TIME_CODES.map((c, i) => ({ id: newId("tcd"), orgId, ...c, sortOrder: i })));
      await d
        .insert(schema.attendanceSettings)
        .values({ orgId, timeCodesSeeded: true })
        .onConflictDoUpdate({ target: schema.attendanceSettings.orgId, set: { timeCodesSeeded: true } });
      rows = await read();
    }
  }
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    workdayCode: r.workdayCode,
    kind: r.kind,
    forTraining: r.forTraining,
    checkLocation: r.checkLocation,
    providerIds: r.providerIds ?? [],
    active: r.active,
  }));
}

export class ClockError extends Error {
  constructor(
    public code: "not_found" | "too_early" | "ended" | "already_in" | "not_in" | "already_out" | "too_far" | "location_needed" | "too_late",
    message: string,
  ) {
    super(message);
  }
}

/** A Scribe's Shift with what a clock tap needs. */
async function clockShift(d: DB, orgId: string, scribeId: string, shiftId: string) {
  return d
    .select({
      id: shifts.id,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      status: shifts.status,
      precharted: shifts.precharted,
      remote: shifts.remote,
      draft: shifts.draft,
      siteLat: sites.latitude,
      siteLng: sites.longitude,
      timezone: sites.timezone,
      providerId: shifts.providerId,
      training: sql<number>`EXISTS (SELECT 1 FROM training_shifts t WHERE t.shift_id = ${shifts.id})`,
    })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId)))
    .get();
}

/**
 * How far the phone is from the Site, per the setting. Precharting Shifts are worked from
 * anywhere (Ale, 2026-12-17): no location is asked for and nothing is flagged. So are
 * Virtual (remote) Shifts (SCH6, docs/adr/0025).
 */
function locate(
  settings: AttendanceSettings,
  shift: { precharted: boolean; remote?: boolean; siteLat: number | null; siteLng: number | null },
  input: ClockInput,
  code?: TimeCode | null,
): { distance: number | null; far: boolean } {
  if (settings.clockInMode === "tap" || shift.precharted || shift.remote || code?.checkLocation === false || shift.siteLat == null || shift.siteLng == null) return { distance: null, far: false };
  if (input.latitude == null || input.longitude == null) {
    if (settings.clockInMode === "require_location") throw new ClockError("location_needed", "Turn on location so Roster can see you're at the site.");
    return { distance: null, far: true };
  }
  const distance = distanceMeters({ lat: input.latitude, lng: input.longitude }, { lat: shift.siteLat, lng: shift.siteLng });
  const far = distance > settings.radiusMeters;
  if (far && settings.clockInMode === "require_location") throw new ClockError("too_far", `You're about ${Math.round(distance)} m from the site. Clock in when you get there.`);
  return { distance, far };
}

export async function clockIn(d: DB, orgId: string, scribeId: string, shiftId: string, input: ClockInput, now = Date.now()) {
  const zone = await orgZone(d, orgId);
  const s = await clockShift(d, orgId, scribeId, shiftId);
  if (!s || s.status !== "assigned" || s.draft) throw new ClockError("not_found", "That shift isn't on your schedule.");
  const settings = await getAttendanceSettings(d, orgId);
  // Early clock-in guard (TIM7): earlier than the window is blocked, or allowed and flagged.
  const policy = await getAttendancePolicy(d, orgId);
  const early = earlyClockIn(s.startsAt, now, settings.earlyMinutes, policy.earlyClockIn);
  if (!early.ok) throw new ClockError("too_early", `You can clock in from ${settings.earlyMinutes} minutes before the shift.`);
  if (now >= Date.parse(s.endsAt)) throw new ClockError("ended", "This shift has ended. Ask your chief scribe to fix your times.");
  const existing = await d.select().from(ar).where(and(eq(ar.shiftId, shiftId), eq(ar.orgId, orgId))).get();
  if (existing?.clockInAt) throw new ClockError("already_in", "You're already clocked in.");
  const code = timeCodeForShift(await listTimeCodes(d, orgId), s.providerId, !!s.training);
  const { distance, far } = locate(settings, s, input, code);
  const at = new Date(now).toISOString();
  const { status, lateMinutes } = statusForClockIn(s.startsAt, at, settings.lateGraceMinutes);
  const values = {
    clockInAt: at,
    inDistanceM: distance,
    farFromSite: far,
    status,
    lateMinutes,
    earlyMinutes: early.flagged ? early.minutesEarly : 0,
    source: "clock" as const,
    timeCodeId: code?.id ?? null,
    providerId: s.providerId,
    workDate: localDate(s.startsAt, s.timezone || zone),
  };
  if (existing) await d.update(ar).set(values).where(eq(ar.id, existing.id));
  else await d.insert(ar).values({ id: newId("att"), orgId, shiftId, scribeId, ...values });
  return { clockInAt: at, status, lateMinutes, farFromSite: far, distanceMeters: distance, earlyMinutes: early.flagged ? early.minutesEarly : 0 };
}

/** PRT4: how long after a clock-in the Scribe can take it back (a mis-tap). */
export const CLOCK_UNDO_MS = 60_000;

/** Takes back a clock-in made in the last minute (PRT4), as if it never happened. */
export async function undoClockIn(d: DB, orgId: string, scribeId: string, shiftId: string, now = Date.now()) {
  const s = await clockShift(d, orgId, scribeId, shiftId);
  if (!s) throw new ClockError("not_found", "That shift isn't on your schedule.");
  const rec = await d.select().from(ar).where(and(eq(ar.shiftId, shiftId), eq(ar.orgId, orgId))).get();
  if (!rec?.clockInAt || rec.source !== "clock") throw new ClockError("not_in", "You're not clocked in.");
  if (rec.clockOutAt) throw new ClockError("already_out", "You're already clocked out.");
  if (now - Date.parse(rec.clockInAt) > CLOCK_UNDO_MS) throw new ClockError("too_late", "It's been more than a minute. Ask your chief scribe to fix your times.");
  await d
    .update(ar)
    .set({ clockInAt: null, inDistanceM: null, farFromSite: false, status: null, lateMinutes: 0, earlyMinutes: 0 })
    .where(eq(ar.id, rec.id));
  return { ok: true as const };
}

export async function clockOut(d: DB, orgId: string, scribeId: string, shiftId: string, input: ClockInput, now = Date.now()) {
  const s = await clockShift(d, orgId, scribeId, shiftId);
  if (!s) throw new ClockError("not_found", "That shift isn't on your schedule.");
  const rec = await d.select().from(ar).where(and(eq(ar.shiftId, shiftId), eq(ar.orgId, orgId))).get();
  if (!rec?.clockInAt) throw new ClockError("not_in", "Clock in first.");
  if (rec.clockOutAt) throw new ClockError("already_out", "You're already clocked out.");
  const settings = await getAttendanceSettings(d, orgId);
  // Clocking out never fails on location: the time still matters most.
  let distance: number | null = null;
  let far = false;
  try {
    const code = rec.timeCodeId ? (await listTimeCodes(d, orgId)).find((c) => c.id === rec.timeCodeId) : null;
    ({ distance, far } = locate({ ...settings, clockInMode: settings.clockInMode === "tap" ? "tap" : "note_location" }, s, input, code));
  } catch {
    /* noted below */
  }
  const at = new Date(now).toISOString();
  await d.update(ar).set({ clockOutAt: at, outDistanceM: distance, farFromSite: rec.farFromSite || far }).where(eq(ar.id, rec.id));
  return { clockOutAt: at };
}

/** A manager marks or fixes one Shift's attendance. */
export async function markAttendance(
  d: DB,
  orgId: string,
  shift: { id: string; scribeId: string; startsAt: string },
  input: { status: "present" | "late" | "no_show" | "excused"; clockInAt?: string | null; clockOutAt?: string | null; note?: string },
  userId: string,
  graceMinutes: number,
) {
  const existing = await d.select().from(ar).where(and(eq(ar.shiftId, shift.id), eq(ar.orgId, orgId))).get();
  const clockInAt = input.clockInAt === undefined ? (existing?.clockInAt ?? null) : input.clockInAt;
  const clockOutAt = input.clockOutAt === undefined ? (existing?.clockOutAt ?? null) : input.clockOutAt;
  let status = input.status;
  let lateMinutes = 0;
  if ((status === "present" || status === "late") && clockInAt) {
    const s = statusForClockIn(shift.startsAt, clockInAt, graceMinutes);
    lateMinutes = s.lateMinutes;
    if (status === "present" && s.status === "late" && input.clockInAt !== undefined) status = "late";
  }
  const values = {
    status,
    lateMinutes: status === "late" ? lateMinutes : 0,
    clockInAt: status === "no_show" ? null : clockInAt,
    clockOutAt: status === "no_show" ? null : clockOutAt,
    source: "manager" as const,
    note: input.note === undefined ? (existing?.note ?? null) : input.note || null,
    markedBy: userId,
    markedAt: nowIso(),
  };
  if (existing) await d.update(ar).set(values).where(eq(ar.id, existing.id));
  else await d.insert(ar).values({ id: newId("att"), orgId, shiftId: shift.id, scribeId: shift.scribeId, ...values });
}

// ---- Free clock-ins (Time Codes not tied to a Shift) -------------------------------

export async function freeClockIn(d: DB, orgId: string, scribeId: string, input: ClockInput, now = Date.now()) {
  const zone = await orgZone(d, orgId);
  const code = (await listTimeCodes(d, orgId)).find((c) => c.id === input.timeCodeId && c.active && c.kind === "free");
  if (!code) throw new ClockError("not_found", "Pick what you're clocking in for.");
  if (input.providerId) {
    const p = await d.select({ id: providers.id }).from(providers).where(and(eq(providers.id, input.providerId), eq(providers.orgId, orgId))).get();
    if (!p) throw new ClockError("not_found", "That provider isn't in Roster.");
  }
  if (code.providerIds.length && (!input.providerId || !code.providerIds.includes(input.providerId))) throw new ClockError("not_found", "Pick the provider this is for.");
  const open = await d.select({ id: ar.id }).from(ar).where(and(eq(ar.orgId, orgId), eq(ar.scribeId, scribeId), sql`${ar.shiftId} IS NULL`, sql`${ar.clockOutAt} IS NULL`)).get();
  if (open) throw new ClockError("already_in", "You're already clocked in. Clock out first.");
  const settings = await getAttendanceSettings(d, orgId);
  const at = new Date(now).toISOString();
  const id = newId("att");
  await d.insert(ar).values({
    id,
    orgId,
    shiftId: null,
    scribeId,
    timeCodeId: code.id,
    providerId: input.providerId ?? null,
    workDate: dateIn(new Date(now), zone),
    clockInAt: at,
    source: "clock",
    approval: settings.freeClockApproval ? "pending" : null,
  });
  return { id, clockInAt: at };
}

export async function freeClockOut(d: DB, orgId: string, scribeId: string, id: string, now = Date.now()) {
  const rec = await d.select().from(ar).where(and(eq(ar.id, id), eq(ar.orgId, orgId), eq(ar.scribeId, scribeId), sql`${ar.shiftId} IS NULL`)).get();
  if (!rec) throw new ClockError("not_found", "That clock-in isn't yours.");
  if (rec.clockOutAt) throw new ClockError("already_out", "You're already clocked out.");
  const at = new Date(now).toISOString();
  await d.update(ar).set({ clockOutAt: at }).where(eq(ar.id, id));
  return { clockOutAt: at };
}

/** Free clock-ins for managers: pending first, then the last 30 days. */
export async function listFreeClocks(d: DB, orgId: string, opts: { pendingOnly?: boolean; scribeId?: string } = {}): Promise<FreeClockView[]> {
  const since = new Date(Date.now() - 30 * DAY_MS).toISOString();
  const rows = await d
    .select({ r: ar, scribeName: scribes.name, codeName: tc.name, providerName: providers.name })
    .from(ar)
    .innerJoin(scribes, eq(scribes.id, ar.scribeId))
    .leftJoin(tc, eq(tc.id, ar.timeCodeId))
    .leftJoin(providers, eq(providers.id, ar.providerId))
    .where(
      and(
        eq(ar.orgId, orgId),
        sql`${ar.shiftId} IS NULL`,
        opts.pendingOnly ? eq(ar.approval, "pending") : gte(ar.clockInAt, since),
        opts.scribeId ? eq(ar.scribeId, opts.scribeId) : undefined,
      ),
    )
    .orderBy(sql`CASE WHEN ${ar.approval} = 'pending' THEN 0 ELSE 1 END`, sql`${ar.clockInAt} DESC`)
    .limit(200);
  return rows.map(({ r, scribeName, codeName, providerName }) => ({
    id: r.id,
    scribeId: r.scribeId,
    scribeName,
    timeCodeName: codeName ?? "Clock-in",
    providerName: providerName ?? null,
    workDate: r.workDate ?? (r.clockInAt ?? "").slice(0, 10),
    clockInAt: r.clockInAt!,
    clockOutAt: r.clockOutAt,
    hours: r.clockInAt && r.clockOutAt ? Math.round(((Date.parse(r.clockOutAt) - Date.parse(r.clockInAt)) / 3_600_000) * 100) / 100 : 0,
    approval: r.approval,
  }));
}

export async function decideFreeClock(d: DB, orgId: string, id: string, approve: boolean, userId: string): Promise<boolean> {
  const res = await d
    .update(ar)
    .set({ approval: approve ? "approved" : "denied", approvedBy: userId, markedAt: nowIso() })
    .where(and(eq(ar.id, id), eq(ar.orgId, orgId), sql`${ar.shiftId} IS NULL`))
    .returning({ id: ar.id });
  return res.length > 0;
}

/** Assigned, published Shifts overlapping [from, to) with their Attendance Record. */
async function shiftsWithAttendance(d: DB, orgId: string, from: string, to: string, scope?: SQL) {
  return d
    .select({
      shiftId: shifts.id,
      scribeId: shifts.scribeId,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      precharted: shifts.precharted,
      providerId: shifts.providerId,
      providerName: providers.name,
      siteName: sites.name,
      timezone: sites.timezone,
      scribeName: scribes.name,
      employeeId: scribes.employeeId,
      rec: {
        status: ar.status,
        clockInAt: ar.clockInAt,
        clockOutAt: ar.clockOutAt,
        lateMinutes: ar.lateMinutes,
        inDistanceM: ar.inDistanceM,
        farFromSite: ar.farFromSite,
        note: ar.note,
        source: ar.source,
        earlyMinutes: ar.earlyMinutes,
        id: ar.id,
      },
      timeCode: tc.name,
      workdayCode: tc.workdayCode,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(scribes, eq(scribes.id, shifts.scribeId))
    .leftJoin(ar, eq(ar.shiftId, shifts.id))
    .leftJoin(tc, eq(tc.id, ar.timeCodeId))
    .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "assigned"), eq(shifts.draft, false), lt(shifts.startsAt, to), gte(shifts.endsAt, from), scope))
    .orderBy(asc(shifts.startsAt));
}

export async function attendanceList(d: DB, orgId: string, from: string, to: string, scope?: SQL, now = Date.now()): Promise<AttendanceRow[]> {
  const zone = await orgZone(d, orgId);
  const settings = await getAttendanceSettings(d, orgId);
  const rows = await shiftsWithAttendance(d, orgId, from, to, scope);
  return rows.map((r) => {
    const rec = r.rec?.id ? r.rec : null;
    return {
      shiftId: r.shiftId,
      scribeId: r.scribeId!,
      scribeName: r.scribeName,
      providerName: r.providerName,
      siteName: r.siteName,
      timezone: r.timezone || zone,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      state: attendanceState(r, rec, now, settings.missingAfterMinutes),
      clockInAt: rec?.clockInAt ?? null,
      clockOutAt: rec?.clockOutAt ?? null,
      lateMinutes: rec?.lateMinutes ?? 0,
      distanceMeters: rec?.inDistanceM ?? null,
      farFromSite: rec?.farFromSite ?? false,
      note: rec?.note ?? null,
      earlyMinutes: rec?.earlyMinutes ?? 0,
    };
  });
}

export function reliability(rows: readonly AttendanceRow[]): ReliabilityRow[] {
  const m = new Map<string, ReliabilityRow & { lateSum: number }>();
  for (const r of rows) {
    if (r.state === "upcoming" || r.state === "working") continue;
    const x = m.get(r.scribeId) ?? { scribeId: r.scribeId, scribeName: r.scribeName, shifts: 0, late: 0, noShows: 0, avgLateMinutes: 0, lateSum: 0 };
    x.shifts += 1;
    if (r.state === "late") {
      x.late += 1;
      x.lateSum += r.lateMinutes;
    }
    if (r.state === "no_show") x.noShows += 1;
    m.set(r.scribeId, x);
  }
  return [...m.values()]
    .map(({ lateSum, ...x }) => ({ ...x, avgLateMinutes: x.late ? Math.round(lateSum / x.late) : 0 }))
    .sort((a, b) => b.noShows - a.noShows || b.late - a.late || a.scribeName.localeCompare(b.scribeName));
}

/**
 * Approved time card corrections (the time card thread's table, docs/adr/0018), by Shift.
 * Read with plain SQL to keep this module independent of that one.
 */
async function approvedCorrections(d1: D1Database, orgId: string, from: string, to: string): Promise<{ ok: boolean; byShift: Map<string, { hours: number; in: string; out: string }> }> {
  const byShift = new Map<string, { hours: number; in: string; out: string }>();
  try {
    const res = await d1
      .prepare(
        "SELECT shift_id, clock_in, clock_out, break_minutes FROM time_card_corrections WHERE org_id = ? AND status = 'approved' AND shift_id IS NOT NULL AND work_date >= ? AND work_date <= ?",
      )
      .bind(orgId, from, to)
      .all<{ shift_id: string; clock_in: string; clock_out: string; break_minutes: number | null }>();
    for (const r of res.results ?? []) {
      const [ih, im] = r.clock_in.split(":").map(Number) as [number, number];
      const [oh, om] = r.clock_out.split(":").map(Number) as [number, number];
      let minutes = oh * 60 + om - (ih * 60 + im);
      if (minutes <= 0) minutes += 24 * 60; // clock_out at or before clock_in = next day
      byShift.set(r.shift_id, { hours: Math.max(0, minutes - (r.break_minutes ?? 0)) / 60, in: r.clock_in, out: r.clock_out });
    }
    return { ok: true, byShift };
  } catch {
    return { ok: false, byShift };
  }
}

/** The pay period containing `date` (Settings > Time off), or the one given. */
export async function periodFor(d: DB, orgId: string, start?: string, end?: string): Promise<{ start: string; end: string }> {
  const zone = await orgZone(d, orgId);
  if (start && end) return { start, end };
  const rules = await getTimeOffRules(d, orgId);
  return payPeriodOf(start ?? dateIn(new Date(), zone), rules.payPeriodAnchor, rules.payPeriodDays);
}

/** The payroll timesheet for a pay period: worked Shifts (started before now), Site-local dates in the period. */
export async function timesheet(d1: D1Database, orgId: string, period: { start: string; end: string }, scope?: SQL, now = Date.now()): Promise<Timesheet> {
  const d = db(d1);
  const zone = await orgZone(d, orgId);
  // Widen by a day each side for timezones, then keep Site-local dates in the period.
  const from = new Date(Date.parse(`${period.start}T00:00:00Z`) - DAY_MS).toISOString();
  const to = new Date(Math.min(Date.parse(`${period.end}T00:00:00Z`) + 2 * DAY_MS, now)).toISOString();
  const [rows, corrections, schedule, codes, training, free] = await Promise.all([
    shiftsWithAttendance(d, orgId, from, to, and(scope, lt(shifts.startsAt, new Date(now).toISOString()))),
    approvedCorrections(d1, orgId, period.start, period.end),
    getScheduleSettings(d, orgId),
    listTimeCodes(d, orgId),
    d.select({ id: schema.trainingShifts.shiftId }).from(schema.trainingShifts).where(eq(schema.trainingShifts.orgId, orgId)),
    // Free clock-ins count once approved, or at once when approval is off; Chief Scribes only see their Providers' or none.
    scope
      ? Promise.resolve([])
      : d
          .select({ r: ar, scribeName: scribes.name, employeeId: scribes.employeeId, codeName: tc.name, workdayCode: tc.workdayCode, providerName: providers.name })
          .from(ar)
          .innerJoin(scribes, eq(scribes.id, ar.scribeId))
          .leftJoin(tc, eq(tc.id, ar.timeCodeId))
          .leftJoin(providers, eq(providers.id, ar.providerId))
          .where(
            and(
              eq(ar.orgId, orgId),
              sql`${ar.shiftId} IS NULL`,
              sql`${ar.clockOutAt} IS NOT NULL`,
              sql`(${ar.approval} IS NULL OR ${ar.approval} = 'approved')`,
              gte(ar.workDate, period.start),
              sql`${ar.workDate} <= ${period.end}`,
            ),
          ),
  ]);
  const trainingIds = new Set(training.map((t) => t.id));
  const inputs: TimesheetInput[] = [];
  for (const r of rows) {
    const tz = r.timezone || zone;
    const date = localDate(r.startsAt, tz);
    if (date < period.start || date > period.end) continue;
    const rec = r.rec?.id ? r.rec : null;
    const fix = corrections.byShift.get(r.shiftId);
    const code = r.timeCode ? { name: r.timeCode, workdayCode: r.workdayCode } : timeCodeForShift(codes, r.providerId, trainingIds.has(r.shiftId));
    inputs.push({
      shiftId: r.shiftId,
      timeCode: code?.name ?? null,
      workdayCode: code?.workdayCode ?? null,
      scribeId: r.scribeId!,
      scribeName: r.scribeName,
      employeeId: r.employeeId,
      providerName: r.providerName,
      siteName: r.siteName,
      timezone: tz,
      date,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      clockInAt: rec?.clockInAt ?? null,
      clockOutAt: rec?.clockOutAt ?? null,
      status: rec?.status ?? null,
      manager: rec?.source === "manager",
      lateMinutes: rec?.lateMinutes ?? 0,
      correctedHours: fix?.hours ?? null,
      correctedIn: fix?.in ?? null,
      correctedOut: fix?.out ?? null,
    });
  }
  for (const f of free) {
    inputs.push({
      shiftId: `free:${f.r.id}`,
      timeCode: f.codeName ?? "Clock-in",
      workdayCode: f.workdayCode ?? null,
      scribeId: f.r.scribeId,
      scribeName: f.scribeName,
      employeeId: f.employeeId,
      providerName: f.providerName ?? "",
      siteName: "",
      timezone: zone,
      date: f.r.workDate!,
      startsAt: f.r.clockInAt!,
      endsAt: f.r.clockOutAt!,
      clockInAt: f.r.clockInAt,
      clockOutAt: f.r.clockOutAt,
      status: null,
      manager: false,
      lateMinutes: 0,
      correctedHours: null,
      correctedIn: null,
      correctedOut: null,
    });
  }
  const lines = buildTimesheet(inputs, schedule.weeklyHoursLimit);
  // Holiday and weekend hours (TIM4), by the line's Site-local date.
  const holidays = new Map((await listPayHolidays(d, orgId, period.start, period.end)).map((h) => [h.date, h.name]));
  for (const l of lines) {
    l.holiday = holidays.get(l.date) ?? null;
    l.weekend = isWeekend(l.date);
  }
  return { period, weeklyLimit: schedule.weeklyHoursLimit, lines, totals: timesheetTotals(lines), correctionsIncluded: corrections.ok };
}

/** The Scribe's Shifts they can clock in to or out of now (from earlyMinutes before, until 4 h after the end if still clocked in). */
export async function portalClockShifts(d: DB, orgId: string, scribeId: string, now = Date.now()): Promise<PortalClock> {
  const zone = await orgZone(d, orgId);
  const settings = await getAttendanceSettings(d, orgId);
  const policy = await getAttendancePolicy(d, orgId);
  const from = new Date(now - 16 * 3_600_000).toISOString();
  // TIM7 "flag": the Shift shows (and can be clocked in to) earlier than the window, flagged.
  const ahead = policy.earlyClockIn === "flag" ? Math.max(settings.earlyMinutes, EARLY_CLOCK_IN_HARD_LIMIT_MINUTES) : settings.earlyMinutes;
  const to = new Date(now + ahead * 60_000).toISOString();
  const rows = await d
    .select({
      shiftId: shifts.id,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      timezone: sites.timezone,
      providerName: providers.name,
      siteName: sites.name,
      precharted: shifts.precharted,
      lat: sites.latitude,
      clockInAt: ar.clockInAt,
      clockOutAt: ar.clockOutAt,
      status: ar.status,
      providerId: shifts.providerId,
      codeName: tc.name,
      training: sql<number>`EXISTS (SELECT 1 FROM training_shifts t WHERE t.shift_id = ${shifts.id})`,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .leftJoin(ar, eq(ar.shiftId, shifts.id))
    .leftJoin(tc, eq(tc.id, ar.timeCodeId))
    .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned"), eq(shifts.draft, false), lt(shifts.startsAt, to), gte(shifts.endsAt, from)))
    .orderBy(asc(shifts.startsAt));
  const shown = rows.filter((r) => {
    if (r.status === "no_show" || r.status === "excused") return false;
    if (r.clockInAt && !r.clockOutAt) return now < Date.parse(r.endsAt) + 4 * 3_600_000;
    if (r.clockOutAt) return now < Date.parse(r.endsAt);
    return now < Date.parse(r.endsAt);
  });
  const codes = await listTimeCodes(d, orgId);
  const freeCodes = codes.filter((c) => c.active && c.kind === "free");
  const since = new Date(now - 7 * DAY_MS).toISOString().slice(0, 10);
  const [workedWith, free] = await Promise.all([
    d
      .selectDistinct({ id: providers.id, name: providers.name })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), gte(shifts.startsAt, new Date(now - 60 * DAY_MS).toISOString())))
      .orderBy(asc(providers.name)),
    d
      .select({ r: ar, codeName: tc.name, providerName: providers.name })
      .from(ar)
      .leftJoin(tc, eq(tc.id, ar.timeCodeId))
      .leftJoin(providers, eq(providers.id, ar.providerId))
      .where(and(eq(ar.orgId, orgId), eq(ar.scribeId, scribeId), sql`${ar.shiftId} IS NULL`, sql`(${ar.clockOutAt} IS NULL OR ${ar.workDate} >= ${since})`))
      .orderBy(sql`${ar.clockInAt} DESC`)
      .limit(10),
  ]);
  return {
    mode: settings.clockInMode,
    freeCodes: freeCodes.map((c) => ({ id: c.id, name: c.name, providerIds: c.providerIds })),
    providers: workedWith,
    free: free.map((f) => ({
      id: f.r.id,
      timeCodeName: f.codeName ?? "Clock-in",
      providerName: f.providerName ?? null,
      clockInAt: f.r.clockInAt!,
      clockOutAt: f.r.clockOutAt,
      approval: f.r.approval,
    })),
    shifts: shown.map((r) => ({
      timeCodeName: r.codeName ?? timeCodeForShift(codes, r.providerId, !!r.training)?.name ?? null,
      shiftId: r.shiftId,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      timezone: r.timezone || zone,
      providerName: r.providerName,
      siteName: r.siteName,
      clockInAt: r.clockInAt ?? null,
      clockOutAt: r.clockOutAt ?? null,
      status: r.status ?? null,
      siteHasLocation: settings.clockInMode !== "tap" && !r.precharted && r.lat != null,
      // TIM7: clocking in now would be flagged as early.
      earlyFlag: !r.clockInAt && earlyClockIn(r.startsAt, now, settings.earlyMinutes, policy.earlyClockIn).flagged,
    })),
  };
}

/** For the hourly job: Shifts that started more than missingAfterMinutes ago (within 6 h) with no clock-in. */
export async function missingClockIns(d: DB, orgId: string, now = Date.now()) {
  const settings = await getAttendanceSettings(d, orgId);
  const latest = new Date(now - settings.missingAfterMinutes * 60_000).toISOString();
  const earliest = new Date(now - 6 * 3_600_000).toISOString();
  return d
    .select({ shiftId: shifts.id, scribeId: shifts.scribeId, scribeName: scribes.name, startsAt: shifts.startsAt, endsAt: shifts.endsAt })
    .from(shifts)
    .innerJoin(scribes, eq(scribes.id, shifts.scribeId))
    .leftJoin(ar, eq(ar.shiftId, shifts.id))
    .where(
      and(
        eq(shifts.orgId, orgId),
        eq(shifts.status, "assigned"),
        eq(shifts.draft, false),
        gte(shifts.startsAt, earliest),
        lt(shifts.startsAt, latest),
        sql`${ar.id} IS NULL`,
      ),
    );
}


