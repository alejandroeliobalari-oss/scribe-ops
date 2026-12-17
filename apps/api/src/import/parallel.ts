/**
 * Parallel-Run Check (ADM2): compares a Humanity Shifts export with Roster for a date range
 * and lists every difference, until Humanity is dropped. Read-only: nothing is stored.
 *
 * Shifts are compared per Provider and Site-local day. Within a day, Shifts with the same
 * start time pair first; the rest pair in time order and count as "different time".
 * A pair with different Scribes is "different scribe". Leftovers are only in one system.
 */
import { and, eq, gte, lt, ne } from "drizzle-orm";
import {
  ParallelCheckInput,
  addDays,
  zonedParts,
  type Mismatch,
  type ParallelReport,
  type ParallelSide,
} from "@scribe-ops/shared";
import type { SQL } from "drizzle-orm";
import { schema, type DB } from "../db/client";
import { matchName, readShifts } from "./read";

const { shifts, providers, sites, scribes } = schema;

interface Side extends ParallelSide {
  providerId: string;
  date: string;
}

export function compareDays(
  humanity: (Side & { row: number })[],
  roster: (Side & { shiftId: string })[],
  providerName: (id: string) => string,
): { matched: number; mismatches: Mismatch[] } {
  const groups = new Map<string, { h: (Side & { row: number })[]; r: (Side & { shiftId: string })[] }>();
  const g = (k: string) => groups.get(k) ?? (groups.set(k, { h: [], r: [] }), groups.get(k)!);
  for (const h of humanity) g(`${h.date}|${h.providerId}`).h.push(h);
  for (const r of roster) g(`${r.date}|${r.providerId}`).r.push(r);
  const mismatches: Mismatch[] = [];
  let matched = 0;
  const strip = <T extends Side>({ providerId: _p, date: _d, ...rest }: T) => rest;
  for (const { h, r } of groups.values()) {
    h.sort((a, b) => a.start.localeCompare(b.start));
    r.sort((a, b) => a.start.localeCompare(b.start));
    const pairs: [Side & { row: number }, Side & { shiftId: string }][] = [];
    const hLeft = [...h];
    const rLeft = [...r];
    // Same start time first.
    for (let i = hLeft.length - 1; i >= 0; i--) {
      const j = rLeft.findIndex((x) => x.start === hLeft[i]!.start);
      if (j >= 0) {
        pairs.push([hLeft[i]!, rLeft[j]!]);
        hLeft.splice(i, 1);
        rLeft.splice(j, 1);
      }
    }
    // Then by order within the day.
    while (hLeft.length && rLeft.length) pairs.push([hLeft.shift()!, rLeft.shift()!]);
    for (const [a, b] of pairs) {
      const base = { date: a.date, provider: providerName(a.providerId), humanity: strip(a), roster: strip(b) };
      const sameScribe = (a.scribe ?? "").toLowerCase() === (b.scribe ?? "").toLowerCase();
      const sameTime = a.start === b.start && a.end === b.end;
      if (sameTime && sameScribe) matched++;
      if (!sameTime) mismatches.push({ kind: "different_time", ...base });
      if (!sameScribe) mismatches.push({ kind: "different_scribe", ...base });
    }
    for (const a of hLeft) mismatches.push({ kind: "missing_in_roster", date: a.date, provider: providerName(a.providerId), humanity: strip(a) });
    for (const b of rLeft) mismatches.push({ kind: "missing_in_humanity", date: b.date, provider: providerName(b.providerId), roster: strip(b) });
  }
  mismatches.sort((x, y) => x.date.localeCompare(y.date) || x.provider.localeCompare(y.provider) || (x.humanity?.start ?? x.roster?.start ?? "").localeCompare(y.humanity?.start ?? y.roster?.start ?? ""));
  return { matched, mismatches };
}

export async function parallelCheck(d: DB, orgId: string, raw: ParallelCheckInput, scope: SQL | undefined): Promise<ParallelReport> {
  const input = ParallelCheckInput.parse(raw);
  const [providerRows, siteRows, scribeRows] = await Promise.all([
    d.select({ id: providers.id, name: providers.name }).from(providers).where(and(eq(providers.orgId, orgId), scope)),
    d.select({ id: sites.id, name: sites.name, timezone: sites.timezone }).from(sites).where(eq(sites.orgId, orgId)),
    d.select({ id: scribes.id, name: scribes.name, workEmail: scribes.workEmail }).from(scribes).where(eq(scribes.orgId, orgId)),
  ]);
  const providerName = (id: string) => providerRows.find((p) => p.id === id)?.name ?? id;
  const scribeById = new Map(scribeRows.map((s) => [s.id, s.name]));
  const siteById = new Map(siteRows.map((s) => [s.id, s]));

  // Humanity side.
  const read = readShifts(input.csv, input.mapping);
  const unreadable = read.problems.map((p) => ({ row: p.row, detail: `${p.label}: ${p.detail}` }));
  const humanity: (Side & { row: number })[] = [];
  const unknown: Mismatch[] = [];
  for (const r of read.rows) {
    if (r.date < input.from || r.date > input.to) continue;
    const p = matchName(r.provider, providerRows);
    const site = r.site ? matchName(r.site, siteRows) : null;
    const scribeName = r.employeeEmail
      ? scribeRows.find((s) => s.workEmail.toLowerCase() === r.employeeEmail)?.name ?? r.employee
      : r.employee
        ? matchName(r.employee, scribeRows)?.name ?? r.employee
        : null;
    const side = { start: r.start, end: r.end, scribe: scribeName, site: site?.name ?? r.site, row: r.row };
    if (!p) {
      unknown.push({ kind: "unknown_provider", date: r.date, provider: r.provider, humanity: side });
      continue;
    }
    humanity.push({ ...side, providerId: p.id, date: r.date });
  }

  // Roster side: non-cancelled Shifts whose Site-local date is in range (padded a day each side, then filtered).
  const lo = `${addDays(input.from, -1)}T00:00:00.000Z`;
  const hi = `${addDays(input.to, 2)}T00:00:00.000Z`;
  const rows = await d
    .select({ id: shifts.id, providerId: shifts.providerId, siteId: shifts.siteId, scribeId: shifts.scribeId, startsAt: shifts.startsAt, endsAt: shifts.endsAt })
    .from(shifts)
    .where(and(eq(shifts.orgId, orgId), gte(shifts.startsAt, lo), lt(shifts.startsAt, hi), ne(shifts.status, "cancelled")));
  const roster: (Side & { shiftId: string })[] = [];
  for (const s of rows) {
    // providerRows is already limited to the manager's Divisions.
    if (!providerRows.some((p) => p.id === s.providerId)) continue;
    const site = siteById.get(s.siteId);
    const tz = site?.timezone ?? input.timezone;
    const start = zonedParts(s.startsAt, tz);
    if (start.date < input.from || start.date > input.to) continue;
    roster.push({
      shiftId: s.id,
      providerId: s.providerId,
      date: start.date,
      start: start.time,
      end: zonedParts(s.endsAt, tz).time,
      scribe: s.scribeId ? scribeById.get(s.scribeId) ?? null : null,
      site: site?.name ?? null,
    });
  }

  const { matched, mismatches } = compareDays(humanity, roster, providerName);
  return {
    from: input.from,
    to: input.to,
    humanityShifts: humanity.length + unknown.length,
    rosterShifts: roster.length,
    matched,
    mismatches: [...mismatches, ...unknown],
    unreadable,
  };
}
