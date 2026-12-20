/**
 * Time off, attendance and payroll, round two (workstream 4, docs/adr/0028): attendance policy
 * (TIM2, TIM5, TIM7), pay holidays (TIM4), attendance points (TIM5) and the pay period close
 * checklist (TIM3). Rules live in @scribe-ops/shared (payroll.ts).
 */
import { and, asc, eq, gte, inArray, isNull, lt, lte, sql } from "drizzle-orm";
import {
  DEFAULT_ATTENDANCE_POLICY,
  localDate,
  scribePoints,
  usFederalHolidays,
  type AttendancePolicy,
  type CloseChecklist,
  type CloseChecklistGroup,
  type MissingPunch,
  type PayHoliday,
  type PayHolidayInput,
  type PointOccurrence,
  type ScribePoints,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";

import { periodFor as cutoffPeriod } from "../time-cards/service";
import { getTimeOffRules } from "../portal/rules";
import { orgZone } from "../org-zone";

const { shifts, sites, providers, scribes, users, attendanceRecords: ar, payHolidays: ph } = schema;
const DAY_MS = 86_400_000;

// ---- Attendance policy -------------------------------------------------------

export async function getAttendancePolicy(d: DB, orgId: string): Promise<AttendancePolicy> {
  const r = await d.select().from(schema.attendanceSettings).where(eq(schema.attendanceSettings.orgId, orgId)).get();
  if (!r) return DEFAULT_ATTENDANCE_POLICY;
  return {
    earlyClockIn: r.earlyClockIn,
    clockOutNudgeMinutes: r.clockOutNudgeMinutes,
    pointsEnabled: r.pointsEnabled,
    pointsLate: r.pointsLate,
    pointsNoShow: r.pointsNoShow,
    pointsCallOut: r.pointsCallOut,
    pointsRollOffMonths: r.pointsRollOffMonths,
    pointsAlertAt: r.pointsAlertAt,
  };
}

export async function saveAttendancePolicy(d: DB, orgId: string, p: AttendancePolicy): Promise<void> {
  await d.insert(schema.attendanceSettings).values({ orgId, ...p }).onConflictDoUpdate({ target: schema.attendanceSettings.orgId, set: p });
}

// ---- Pay holidays (TIM4) -------------------------------------------------------

export async function listPayHolidays(d: DB, orgId: string, from = "0000-01-01", to = "9999-12-31"): Promise<PayHoliday[]> {
  return d
    .select({ id: ph.id, date: ph.date, name: ph.name })
    .from(ph)
    .where(and(eq(ph.orgId, orgId), gte(ph.date, from), lte(ph.date, to)))
    .orderBy(asc(ph.date));
}

export async function addPayHolidays(d: DB, orgId: string, list: PayHolidayInput[]): Promise<number> {
  if (!list.length) return 0;
  const res = await d
    .insert(ph)
    .values(list.map((h) => ({ id: newId("hol"), orgId, date: h.date, name: h.name })))
    .onConflictDoNothing()
    .returning({ id: ph.id });
  return res.length;
}

export const addUsHolidays = (d: DB, orgId: string, year: number) => addPayHolidays(d, orgId, usFederalHolidays(year));

export async function deletePayHoliday(d: DB, orgId: string, id: string): Promise<boolean> {
  const res = await d.delete(ph).where(and(eq(ph.id, id), eq(ph.orgId, orgId))).returning({ id: ph.id });
  return res.length > 0;
}

// ---- Attendance points (TIM5) --------------------------------------------------

/** Lateness, no-shows and call-outs since `since` (Site-local dates), per Scribe. */
async function occurrences(d: DB, orgId: string, since: string, scribeId?: string): Promise<Map<string, { name: string; list: PointOccurrence[] }>> {
  const zone = await orgZone(d, orgId);
  const from = new Date(Date.parse(`${since}T00:00:00Z`) - DAY_MS).toISOString();
  const [marks, calls] = await Promise.all([
    d
      .select({ scribeId: ar.scribeId, name: scribes.name, status: ar.status, startsAt: shifts.startsAt, tz: sites.timezone, provider: providers.name, site: sites.name })
      .from(ar)
      .innerJoin(shifts, eq(shifts.id, ar.shiftId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(scribes, eq(scribes.id, ar.scribeId))
      .where(and(eq(ar.orgId, orgId), inArray(ar.status, ["late", "no_show"]), gte(shifts.startsAt, from), scribeId ? eq(ar.scribeId, scribeId) : undefined)),
    d
      .select({ scribeId: schema.callOuts.scribeId, name: scribes.name, date: schema.callOuts.date, provider: providers.name, site: sites.name })
      .from(schema.callOuts)
      .innerJoin(scribes, eq(scribes.id, schema.callOuts.scribeId))
      .leftJoin(shifts, eq(shifts.id, schema.callOuts.shiftId))
      .leftJoin(providers, eq(providers.id, shifts.providerId))
      .leftJoin(sites, eq(sites.id, shifts.siteId))
      .where(
        and(
          eq(schema.callOuts.orgId, orgId),
          inArray(schema.callOuts.status, ["approved", "attested"]),
          gte(schema.callOuts.date, since),
          scribeId ? eq(schema.callOuts.scribeId, scribeId) : undefined,
        ),
      ),
  ]);
  const out = new Map<string, { name: string; list: PointOccurrence[] }>();
  const add = (id: string, name: string, o: PointOccurrence) => {
    const x = out.get(id) ?? { name, list: [] };
    x.list.push(o);
    out.set(id, x);
  };
  for (const m of marks) {
    const date = localDate(m.startsAt, m.tz || zone);
    if (date >= since) add(m.scribeId, m.name, { kind: m.status === "late" ? "late" : "no_show", date, label: `${m.provider} · ${m.site}` });
  }
  for (const c of calls) add(c.scribeId, c.name, { kind: "call_out", date: c.date, label: c.provider ? `${c.provider} · ${c.site ?? ""}` : "Call-out" });
  return out;
}

/** Everyone's points still counting today, highest first; only Scribes with any. */
export async function pointsBoard(d: DB, orgId: string, today: string, policy?: AttendancePolicy, scribeId?: string): Promise<ScribePoints[]> {
  const p = policy ?? (await getAttendancePolicy(d, orgId));
  const since = new Date(Date.parse(`${today}T00:00:00Z`));
  since.setUTCMonth(since.getUTCMonth() - p.pointsRollOffMonths);
  const occ = await occurrences(d, orgId, since.toISOString().slice(0, 10), scribeId);
  return [...occ.entries()]
    .map(([id, x]) => scribePoints({ scribeId: id, scribeName: x.name }, x.list, p, today))
    .filter((s) => s.total > 0)
    .sort((a, b) => b.total - a.total || a.scribeName.localeCompare(b.scribeName));
}

// ---- Pay period close checklist (TIM3) ------------------------------------------

/** The pay period containing `date` (or today), with its cutoff instant. */
export async function closePeriod(d: DB, orgId: string, date: string) {
  return cutoffPeriod(date, await getTimeOffRules(d, orgId), await orgZone(d, orgId));
}

/** Past Shifts in the period with no clock-in, or clocked in but never out. */
export async function missingPunches(d: DB, orgId: string, period: { start: string; end: string }, now = Date.now()): Promise<(MissingPunch & { providerId: string })[]> {
  const zone = await orgZone(d, orgId);
  const from = new Date(Date.parse(`${period.start}T00:00:00Z`) - DAY_MS).toISOString();
  const to = new Date(Math.min(Date.parse(`${period.end}T00:00:00Z`) + 2 * DAY_MS, now)).toISOString();
  const rows = await d
    .select({
      shiftId: shifts.id,
      providerId: shifts.providerId,
      providerName: providers.name,
      scribeName: scribes.name,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      tz: sites.timezone,
      recId: ar.id,
      clockInAt: ar.clockInAt,
      clockOutAt: ar.clockOutAt,
      status: ar.status,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(scribes, eq(scribes.id, shifts.scribeId))
    .leftJoin(ar, eq(ar.shiftId, shifts.id))
    .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "assigned"), eq(shifts.draft, false), gte(shifts.startsAt, from), lt(shifts.endsAt, to)))
    .orderBy(asc(shifts.startsAt));
  const out: (MissingPunch & { providerId: string })[] = [];
  for (const r of rows) {
    const tz = r.tz || zone;
    const date = localDate(r.startsAt, tz);
    if (date < period.start || date > period.end) continue;
    if (r.status === "no_show" || r.status === "excused") continue;
    const problem = !r.clockInAt ? "no_clock_in" : !r.clockOutAt ? "no_clock_out" : null;
    if (!problem) continue;
    out.push({ shiftId: r.shiftId, providerId: r.providerId, scribeName: r.scribeName, providerName: r.providerName, startsAt: r.startsAt, endsAt: r.endsAt, timezone: tz, problem });
  }
  return out;
}

/**
 * One group per Chief Scribe (their Divisions' Providers), plus one for the senior roles
 * (Providers with no Chief Scribe, and org-wide free clock-ins). `onlyUserId` limits it to one
 * chief's group (a Chief Scribe sees their own).
 */
export async function closeChecklist(d: DB, orgId: string, date: string, onlyUserId?: string, now = Date.now()): Promise<CloseChecklist> {
  const period = await closePeriod(d, orgId, date);
  const [chiefs, provs, punches, corrections, overtime, free, signs] = await Promise.all([
    d
      .select({ userId: users.id, name: users.name, divisionId: schema.managerDivisions.divisionId, divisionName: schema.divisions.name })
      .from(users)
      .innerJoin(schema.managerDivisions, eq(schema.managerDivisions.userId, users.id))
      .innerJoin(schema.divisions, eq(schema.divisions.id, schema.managerDivisions.divisionId))
      .where(and(eq(users.orgId, orgId), eq(users.role, "chief_scribe"), isNull(users.removedAt)))
      .orderBy(asc(users.name)),
    d.select({ id: providers.id, divisionId: providers.divisionId }).from(providers).where(eq(providers.orgId, orgId)),
    missingPunches(d, orgId, period, now),
    d
      .select({ providerId: schema.timeCardCorrections.providerId })
      .from(schema.timeCardCorrections)
      .where(
        and(
          eq(schema.timeCardCorrections.orgId, orgId),
          eq(schema.timeCardCorrections.status, "pending"),
          gte(schema.timeCardCorrections.workDate, period.start),
          lte(schema.timeCardCorrections.workDate, period.end),
        ),
      ),
    d
      .select({ providerId: shifts.providerId, startsAt: shifts.startsAt })
      .from(schema.overtimeApprovals)
      .innerJoin(shifts, eq(shifts.id, schema.overtimeApprovals.shiftId))
      .where(and(eq(schema.overtimeApprovals.orgId, orgId), eq(schema.overtimeApprovals.status, "pending"))),
    d
      .select({ n: sql<number>`count(*)` })
      .from(ar)
      .where(and(eq(ar.orgId, orgId), isNull(ar.shiftId), eq(ar.approval, "pending"), gte(ar.workDate, period.start), lte(ar.workDate, period.end)))
      .get(),
    d.select().from(schema.payPeriodSignoffs).where(and(eq(schema.payPeriodSignoffs.orgId, orgId), eq(schema.payPeriodSignoffs.periodEnd, period.end))),
  ]);
  const divOf = new Map(provs.map((p) => [p.id, p.divisionId]));
  const chiefsOfDiv = new Map<string, string[]>();
  const groups = new Map<string, CloseChecklistGroup>();
  for (const c of chiefs) {
    chiefsOfDiv.set(c.divisionId, [...(chiefsOfDiv.get(c.divisionId) ?? []), c.userId]);
    const g = groups.get(c.userId) ?? blank(c.userId, c.name);
    g.divisions.push(c.divisionName);
    groups.set(c.userId, g);
  }
  const senior = blank(null, "Senior roles (providers with no chief scribe)");
  /** Each item counts for every chief of its Provider's Division, or the senior group when none. */
  const owners = (providerId: string | null) => {
    const div = providerId ? divOf.get(providerId) : null;
    const ids = div ? (chiefsOfDiv.get(div) ?? []) : [];
    return ids.length ? ids.map((id) => groups.get(id)!) : [senior];
  };
  for (const p of punches) for (const g of owners(p.providerId)) g.missingPunches += 1;
  for (const c of corrections) for (const g of owners(c.providerId)) g.correctionsWaiting += 1;
  const periodStart = new Date(Date.parse(`${period.start}T00:00:00Z`) - DAY_MS).toISOString();
  const periodEnd = new Date(Date.parse(`${period.end}T00:00:00Z`) + 2 * DAY_MS).toISOString();
  for (const o of overtime) if (o.startsAt >= periodStart && o.startsAt < periodEnd) for (const g of owners(o.providerId)) g.overtimeToApprove += 1;
  senior.freeClocksWaiting = Number(free?.n ?? 0);
  const all = [...groups.values(), senior];
  for (const g of groups.values()) {
    const s = signs.find((x) => x.userId === g.userId);
    if (s) {
      g.signedOffAt = s.signedAt;
      g.signedOffBy = s.signedByName;
    }
  }
  // The senior group's sign-off is stored under the senior who signed it; show the latest one.
  const seniorSign = signs.filter((s) => !groups.has(s.userId)).sort((a, b) => b.signedAt.localeCompare(a.signedAt))[0];
  if (seniorSign) {
    senior.signedOffAt = seniorSign.signedAt;
    senior.signedOffBy = seniorSign.signedByName;
  }
  const shown = onlyUserId ? all.filter((g) => g.userId === onlyUserId) : all;
  return { period, groups: shown };
}

function blank(userId: string | null, name: string): CloseChecklistGroup {
  return { userId, name, divisions: [], correctionsWaiting: 0, missingPunches: 0, overtimeToApprove: 0, freeClocksWaiting: 0, signedOffAt: null, signedOffBy: null };
}

/** A chief signs off (or takes back) their checklist for the period ending `periodEnd`. */
export async function signOff(d: DB, orgId: string, user: { userId: string; name: string }, periodEnd: string, signed: boolean): Promise<void> {
  const t = schema.payPeriodSignoffs;
  if (!signed) {
    await d.delete(t).where(and(eq(t.orgId, orgId), eq(t.userId, user.userId), eq(t.periodEnd, periodEnd)));
    return;
  }
  const row = { orgId, userId: user.userId, periodEnd, signedByName: user.name, signedAt: nowIso() };
  await d.insert(t).values(row).onConflictDoUpdate({ target: [t.userId, t.periodEnd], set: { signedAt: row.signedAt, signedByName: row.signedByName } });
}
