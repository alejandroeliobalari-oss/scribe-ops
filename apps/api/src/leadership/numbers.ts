/**
 * Division numbers for leadership (docs/adr/0048): fill rate, time to fill, call-outs and late time
 * card corrections, per Division and date range. Loaded once for a span (loadFacts), then counted
 * for any part of it (numbersFrom), so a goal's 6-week trend is one set of queries.
 */
import { and, eq, gte, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { localDate, type DivisionNumbers } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { orgZone } from "../org-zone";

const { shifts, providers, sites, callOuts, timeCardCorrections, divisions, managerDivisions, users } = schema;
const HOUR = 3_600_000;

export interface Facts {
  shifts: { date: string; divisionId: string | null; assigned: boolean; hoursToFill: number | null }[];
  callOuts: { date: string; divisionId: string | null }[];
  late: { date: string; divisionId: string | null }[];
}

/** Divisions as "all" (every one in the org) or a list of ids. */
export type DivisionSet = "all" | string[];

const inDivisions = (set: DivisionSet) => (set === "all" ? undefined : set.length ? inArray(providers.divisionId, set) : sql`0`);

export async function loadFacts(d: DB, orgId: string, set: DivisionSet, from: string, to: string): Promise<Facts> {
  const zone = await orgZone(d, orgId);
  const lo = new Date(Date.parse(`${from}T00:00:00Z`) - 14 * HOUR).toISOString();
  const hi = new Date(Date.parse(`${to}T00:00:00Z`) + 38 * HOUR).toISOString();
  const [rows, outs, late] = await Promise.all([
    d
      .select({ startsAt: shifts.startsAt, status: shifts.status, scribeId: shifts.scribeId, openedAt: shifts.openedAt, filledAt: shifts.filledAt, tz: sites.timezone, divisionId: providers.divisionId })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, orgId), gte(shifts.startsAt, lo), lt(shifts.startsAt, hi), ne(shifts.status, "cancelled"), eq(shifts.draft, false), inDivisions(set))),
    d
      .select({ date: callOuts.date, divisionId: providers.divisionId })
      .from(callOuts)
      .innerJoin(shifts, eq(shifts.id, callOuts.shiftId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(callOuts.orgId, orgId), gte(callOuts.date, from), lte(callOuts.date, to), inArray(callOuts.status, ["awaiting_chief", "approved", "attested"]), inDivisions(set))),
    d
      .select({ date: timeCardCorrections.workDate, divisionId: providers.divisionId })
      .from(timeCardCorrections)
      .innerJoin(providers, eq(providers.id, timeCardCorrections.providerId))
      .where(and(eq(timeCardCorrections.orgId, orgId), eq(timeCardCorrections.late, true), ne(timeCardCorrections.status, "withdrawn"), gte(timeCardCorrections.workDate, from), lte(timeCardCorrections.workDate, to), inDivisions(set))),
  ]);
  return {
    shifts: rows.flatMap((r) => {
      const date = localDate(r.startsAt, r.tz || zone);
      if (date < from || date > to) return [];
      const assigned = r.status === "assigned" && !!r.scribeId;
      const hoursToFill = assigned && r.openedAt && r.filledAt && r.filledAt >= r.openedAt ? (Date.parse(r.filledAt) - Date.parse(r.openedAt)) / HOUR : null;
      return [{ date, divisionId: r.divisionId, assigned, hoursToFill }];
    }),
    callOuts: outs,
    late,
  };
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The numbers for these Divisions (null = every Division in the facts) between two dates, inclusive. */
export function numbersFrom(f: Facts, divisionIds: ReadonlySet<string> | null, from: string, to: string): DivisionNumbers {
  const ok = (r: { date: string; divisionId: string | null }) => r.date >= from && r.date <= to && (!divisionIds || (!!r.divisionId && divisionIds.has(r.divisionId)));
  const mine = f.shifts.filter(ok);
  const assigned = mine.filter((s) => s.assigned).length;
  return {
    total: mine.length,
    assigned,
    fillRate: mine.length ? assigned / mine.length : null,
    timeToFill: median(mine.flatMap((s) => (s.hoursToFill === null ? [] : [s.hoursToFill]))),
    lateCorrections: f.late.filter(ok).length,
    callOuts: f.callOuts.filter(ok).length,
  };
}

/** The Divisions a manager sees, by name: their own for a Chief Scribe; the assigned Clients' (and unplaced) for a limited Senior Chief; else all. */
export async function visibleDivisions(d: DB, u: { orgId: string; divisionIds: string[] | null; clientIds?: string[] | null }): Promise<{ id: string; name: string }[]> {
  const rows = await d.select({ id: divisions.id, name: divisions.name, clientId: divisions.clientId }).from(divisions).where(eq(divisions.orgId, u.orgId)).orderBy(divisions.name);
  if (u.divisionIds !== null) return rows.filter((r) => u.divisionIds!.includes(r.id)).map(({ id, name }) => ({ id, name }));
  if (u.clientIds?.length) return rows.filter((r) => !r.clientId || u.clientIds!.includes(r.clientId)).map(({ id, name }) => ({ id, name }));
  return rows.map(({ id, name }) => ({ id, name }));
}

/** Chief Scribes on the team (not removed) and their Divisions. */
export async function chiefsWithDivisions(d: DB, orgId: string): Promise<{ userId: string; name: string; divisionIds: string[] }[]> {
  const rows = await d
    .select({ userId: users.id, name: users.name, divisionId: managerDivisions.divisionId })
    .from(users)
    .innerJoin(managerDivisions, eq(managerDivisions.userId, users.id))
    .where(and(eq(users.orgId, orgId), eq(users.role, "chief_scribe"), sql`${users.removedAt} is null`))
    .orderBy(users.name);
  const out = new Map<string, { userId: string; name: string; divisionIds: string[] }>();
  for (const r of rows) (out.get(r.userId) ?? out.set(r.userId, { userId: r.userId, name: r.name, divisionIds: [] }).get(r.userId)!).divisionIds.push(r.divisionId);
  return [...out.values()];
}
