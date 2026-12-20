/**
 * Reads the facts for the reports in metrics/reports.ts (workstream 8). Every query filters on
 * org_id and, for Chief Scribes, on the Providers in their Divisions (`scope`).
 * Shared by the /api/metrics routes, the Monday briefing and the monthly report.
 */
import { and, eq, gte, inArray, isNotNull, lt, ne, sql, type SQL } from "drizzle-orm";
import { AutomationKind } from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { addDays, dateIn } from "../assistant/util";
import { getScheduleSettings } from "../shifts/warnings";
import { published } from "../shifts/published";
import {
  computeForecast,
  computeReports,
  computeRoi,
  computeUnfilledRisk,
  orgOffsetMinutes,
  sundayOf,
  type Lookup,
  type ReportShift,
} from "./reports";
import { orgZone } from "../org-zone";

const { shifts, providers, sites, scribes, divisions, callOuts, timeOffRequests, automationLog } = schema;

/** "all", or the Provider ids a Chief Scribe may see (auth/scope.ts). */
export type Scope = "all" | string[];

const inScope = (scope: Scope): SQL | undefined => (scope === "all" ? undefined : scope.length ? inArray(shifts.providerId, scope) : sql`0`);

const shiftCols = {
  id: shifts.id,
  startsAt: shifts.startsAt,
  endsAt: shifts.endsAt,
  status: shifts.status,
  scribeId: shifts.scribeId,
  siteId: shifts.siteId,
  providerId: shifts.providerId,
  divisionId: providers.divisionId,
  incentiveCents: shifts.incentiveCents,
  openedAt: shifts.openedAt,
  filledAt: shifts.filledAt,
};

async function shiftsBetween(d: DB, orgId: string, scope: Scope, from: string, to: string, extra?: SQL): Promise<ReportShift[]> {
  return d
    .select(shiftCols)
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .where(and(eq(shifts.orgId, orgId), gte(shifts.startsAt, from), lt(shifts.startsAt, to), inScope(scope), extra));
}

export async function loadLookup(d: DB, orgId: string): Promise<Lookup> {
  const [s, si, p, dv] = await Promise.all([
    d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(eq(scribes.orgId, orgId)),
    d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, orgId)),
    d.select({ id: providers.id, name: providers.name, divisionId: providers.divisionId }).from(providers).where(eq(providers.orgId, orgId)),
    d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(eq(divisions.orgId, orgId)),
  ]);
  return {
    scribes: new Map(s.map((r) => [r.id, r.name])),
    sites: new Map(si.map((r) => [r.id, r.name])),
    providers: new Map(p.map((r) => [r.id, { name: r.name, divisionId: r.divisionId }])),
    divisions: new Map(dv.map((r) => [r.id, r.name])),
  };
}

/** Divisions a Chief Scribe sees: those of their Providers. Senior roles see all. */
function scopedLookup(lookup: Lookup, scope: Scope): Lookup {
  if (scope === "all") return lookup;
  const mine = new Set(scope.map((id) => lookup.providers.get(id)?.divisionId).filter((x): x is string => !!x));
  return { ...lookup, divisions: new Map([...lookup.divisions].filter(([id]) => mine.has(id))) };
}

export async function loadReports(env: Bindings, orgId: string, range: { from: string; to: string }, scope: Scope, now = new Date()) {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  // Whole Sunday-to-Saturday weeks around the range, padded a day for time zones, so overtime adds up right.
  const lo = `${addDays(sundayOf(range.from), -1)}T00:00:00.000Z`;
  const hi = `${addDays(sundayOf(range.to), 9)}T00:00:00.000Z`;
  const att = schema.attendanceRecords;
  const [shiftRows, outs, scribeRows, lookup, limits, marks] = await Promise.all([
    shiftsBetween(d, orgId, scope, lo, hi),
    d
      .select({ scribeId: callOuts.scribeId, shiftId: callOuts.shiftId, date: callOuts.date, siteId: shifts.siteId, divisionId: providers.divisionId })
      .from(callOuts)
      .innerJoin(shifts, eq(shifts.id, callOuts.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(callOuts.orgId, orgId), gte(callOuts.date, range.from), lt(callOuts.date, addDays(range.to, 1)), ne(callOuts.status, "withdrawn"), inScope(scope))),
    d
      .select({ id: scribes.id, name: scribes.name, startDate: scribes.startDate, createdAt: scribes.createdAt, lastDayAvailable: scribes.lastDayAvailable, active: scribes.active })
      .from(scribes)
      .where(eq(scribes.orgId, orgId)),
    loadLookup(d, orgId),
    getScheduleSettings(d, orgId),
    d
      .select({ shiftId: att.shiftId, status: att.status })
      .from(att)
      .innerJoin(shifts, eq(shifts.id, att.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(att.orgId, orgId), inArray(att.status, ["late", "no_show"]), gte(shifts.startsAt, lo), lt(shifts.startsAt, hi), inScope(scope))),
  ]);
  return computeReports({
    range,
    shifts: shiftRows,
    callOuts: outs,
    attendance: marks.flatMap((m) => (m.shiftId ? [{ shiftId: m.shiftId, status: m.status }] : [])),
    scribes: scribeRows,
    lookup: scopedLookup(lookup, scope),
    weeklyHoursLimit: limits.weeklyHoursLimit,
    offsetMin: orgOffsetMinutes(zone, now),
    today: dateIn(now, zone),
  });
}

export async function loadRoi(env: Bindings, orgId: string, now = new Date()) {
  const zone = await orgZone(db(env.DB), orgId);
  const rows = await db(env.DB)
    .select({ kind: automationLog.kind, createdAt: automationLog.createdAt })
    .from(automationLog)
    .where(eq(automationLog.orgId, orgId));
  const log = rows.flatMap((r) => {
    const k = AutomationKind.safeParse(r.kind);
    return k.success ? [{ kind: k.data, createdAt: r.createdAt }] : [];
  });
  return computeRoi(log, dateIn(now, zone));
}

export async function loadForecast(env: Bindings, orgId: string, weeks: number, scope: Scope, now = new Date()) {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const today = dateIn(now, zone);
  const to = `${addDays(today, weeks * 7 + 8)}T00:00:00.000Z`;
  const [rows, people, off] = await Promise.all([
    shiftsBetween(d, orgId, scope, `${addDays(today, -1)}T00:00:00.000Z`, to, and(published(), ne(shifts.status, "cancelled"))),
    d.select({ id: scribes.id, name: scribes.name, lastDayAvailable: scribes.lastDayAvailable }).from(scribes).where(eq(scribes.orgId, orgId)),
    d
      .select({ scribeId: timeOffRequests.scribeId, startDate: timeOffRequests.startDate, endDate: timeOffRequests.endDate })
      .from(timeOffRequests)
      .where(and(eq(timeOffRequests.orgId, orgId), inArray(timeOffRequests.status, ["approved", "finding_coverage"]), gte(timeOffRequests.endDate, today))),
  ]);
  return computeForecast({ today, weeks, shifts: rows, scribes: people, timeOff: off, offsetMin: orgOffsetMinutes(zone, now) });
}

/** Open Shifts in the next `days` days ranked by how likely they are to stay unfilled (AI6). */
export async function loadUnfilledRisk(env: Bindings, orgId: string, days: number, scope: Scope, now = new Date()) {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const nowIso = now.toISOString();
  const [history, upcoming, lookup] = await Promise.all([
    shiftsBetween(d, orgId, scope, new Date(now.getTime() - 182 * 86_400_000).toISOString(), nowIso, isNotNull(shifts.openedAt)),
    shiftsBetween(d, orgId, scope, nowIso, new Date(now.getTime() + days * 86_400_000).toISOString(), and(eq(shifts.status, "open"), published())),
    loadLookup(d, orgId),
  ]);
  return computeUnfilledRisk({ now: now.getTime(), history, upcoming, lookup, offsetMin: orgOffsetMinutes(zone, now) });
}
