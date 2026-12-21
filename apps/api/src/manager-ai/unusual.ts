/**
 * Unusual-pattern alerts (AI4, docs/adr/0031): once a day, compare the last 4 weeks' call-out
 * and lateness rates per Site and per Scribe with the 12 weeks before. A clear jump becomes an
 * alert on the Today page and one notification (senior roles; for a Scribe, their chiefs too).
 * Counting only, no model: the numbers are the reason, shown as they are.
 */
import { and, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import { detectJumps, unusualSentence, UNUSUAL_BASELINE_DAYS, UNUSUAL_RECENT_DAYS, type RateInput, type UnusualKind, type UnusualScope } from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { notify, SENIOR_MANAGERS } from "../notifications/notify";
import { addDays, dateIn } from "../assistant/util";
import { chiefDirectory } from "./stale";
import { orgZone, orgZonesForRun } from "../org-zone";

const { shifts, scribes, sites, callOuts, attendanceRecords } = schema;

type Counts = Map<string, { name: string; recent: number; base: number }>;

function merge(into: Counts, rows: { id: string | null; name: string | null; recent: number | null; base: number | null }[]) {
  for (const r of rows) {
    if (!r.id) continue;
    const e = into.get(r.id) ?? { name: r.name ?? "", recent: 0, base: 0 };
    e.recent += Number(r.recent ?? 0);
    e.base += Number(r.base ?? 0);
    into.set(r.id, e);
  }
}

function rates(shiftCounts: Counts, events: Counts, addEventsToShifts: boolean): RateInput[] {
  return [...events.entries()].map(([id, e]) => {
    const s = shiftCounts.get(id) ?? { name: e.name, recent: 0, base: 0 };
    return {
      subjectId: id,
      subjectName: s.name || e.name,
      recentEvents: e.recent,
      baselineEvents: e.base,
      recentShifts: s.recent + (addEventsToShifts ? e.recent : 0),
      baselineShifts: s.base + (addEventsToShifts ? e.base : 0),
    };
  });
}

/** The jumps for an org right now, by kind and scope. */
export async function findUnusual(d: DB, orgId: string, now: Date): Promise<{ kind: UnusualKind; scope: UnusualScope; jumps: ReturnType<typeof detectJumps> }[]> {
  const zone = await orgZone(d, orgId);
  const today = dateIn(now, zone);
  const recentFrom = addDays(today, -UNUSUAL_RECENT_DAYS);
  const baseFrom = addDays(recentFrom, -UNUSUAL_BASELINE_DAYS);
  const recentIso = `${recentFrom}T00:00:00.000Z`;
  const baseIso = `${baseFrom}T00:00:00.000Z`;
  const nowIso = now.toISOString();
  const recentCase = (col: unknown, from: string) => sql<number>`sum(case when ${col} >= ${from} then 1 else 0 end)`;
  const baseCase = (col: unknown, from: string) => sql<number>`sum(case when ${col} < ${from} then 1 else 0 end)`;
  const pastShifts = and(eq(shifts.orgId, orgId), eq(shifts.draft, false), gte(shifts.startsAt, baseIso), lt(shifts.startsAt, nowIso));

  const [siteShifts, scribeShifts, coSite, coScribe, lateSite, lateScribe] = await Promise.all([
    d
      .select({ id: shifts.siteId, name: sites.name, recent: recentCase(shifts.startsAt, recentIso), base: baseCase(shifts.startsAt, recentIso) })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(pastShifts, ne(shifts.status, "cancelled")))
      .groupBy(shifts.siteId),
    d
      .select({ id: shifts.scribeId, name: scribes.name, recent: recentCase(shifts.startsAt, recentIso), base: baseCase(shifts.startsAt, recentIso) })
      .from(shifts)
      .innerJoin(scribes, eq(scribes.id, shifts.scribeId))
      .where(and(pastShifts, eq(shifts.status, "assigned"), eq(scribes.active, true)))
      .groupBy(shifts.scribeId),
    d
      .select({ id: shifts.siteId, name: sites.name, recent: recentCase(callOuts.date, recentFrom), base: baseCase(callOuts.date, recentFrom) })
      .from(callOuts)
      .innerJoin(shifts, eq(shifts.id, callOuts.shiftId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(callOuts.orgId, orgId), gte(callOuts.date, baseFrom), lt(callOuts.date, today), inArray(callOuts.status, ["awaiting_chief", "approved", "attested"])))
      .groupBy(shifts.siteId),
    d
      .select({ id: callOuts.scribeId, name: scribes.name, recent: recentCase(callOuts.date, recentFrom), base: baseCase(callOuts.date, recentFrom) })
      .from(callOuts)
      .innerJoin(scribes, eq(scribes.id, callOuts.scribeId))
      .where(and(eq(callOuts.orgId, orgId), eq(scribes.active, true), gte(callOuts.date, baseFrom), lt(callOuts.date, today), inArray(callOuts.status, ["awaiting_chief", "approved", "attested"])))
      .groupBy(callOuts.scribeId),
    d
      .select({ id: shifts.siteId, name: sites.name, recent: recentCase(shifts.startsAt, recentIso), base: baseCase(shifts.startsAt, recentIso) })
      .from(attendanceRecords)
      .innerJoin(shifts, eq(shifts.id, attendanceRecords.shiftId))
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(attendanceRecords.orgId, orgId), pastShifts, sql`(${attendanceRecords.status} = 'late' or ${attendanceRecords.lateMinutes} > 0)`))
      .groupBy(shifts.siteId),
    d
      .select({ id: attendanceRecords.scribeId, name: scribes.name, recent: recentCase(shifts.startsAt, recentIso), base: baseCase(shifts.startsAt, recentIso) })
      .from(attendanceRecords)
      .innerJoin(shifts, eq(shifts.id, attendanceRecords.shiftId))
      .innerJoin(scribes, eq(scribes.id, attendanceRecords.scribeId))
      .where(and(eq(attendanceRecords.orgId, orgId), pastShifts, eq(scribes.active, true), sql`(${attendanceRecords.status} = 'late' or ${attendanceRecords.lateMinutes} > 0)`))
      .groupBy(attendanceRecords.scribeId),
  ]);
  const counts = (rows: Parameters<typeof merge>[1]) => {
    const m: Counts = new Map();
    merge(m, rows);
    return m;
  };
  const sShifts = counts(siteShifts);
  const pShifts = counts(scribeShifts);
  return [
    // A called-out Shift is usually reassigned or open, so a Scribe's call-outs are added to their Shifts.
    { kind: "call_outs", scope: "site", jumps: detectJumps(rates(sShifts, counts(coSite), false)) },
    { kind: "call_outs", scope: "scribe", jumps: detectJumps(rates(pShifts, counts(coScribe), true)) },
    { kind: "lateness", scope: "site", jumps: detectJumps(rates(sShifts, counts(lateSite), false)) },
    { kind: "lateness", scope: "scribe", jumps: detectJumps(rates(pShifts, counts(lateScribe), false)) },
  ];
}

/** Monday of the week containing this date. */
export function weekOf(date: string): string {
  const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
}

export const unusualLink = (scope: UnusualScope, subjectId: string) => (scope === "scribe" ? `/scribes/${subjectId}` : `/sites?id=${subjectId}`);

/** Daily: store new jumps (one per subject per week) and tell the right managers once. */
export async function runUnusualDaily(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  let created = 0;
  for (const { id: orgId, tz: zone } of await orgZonesForRun(env, "unusual-patterns")) {
    const week = weekOf(dateIn(now, zone));
    const found = await findUnusual(d, orgId, now);
    if (!found.some((f) => f.jumps.length)) continue;
    const dir = await chiefDirectory(d, orgId);
    for (const { kind, scope, jumps } of found) {
      // At most 5 per kind and scope a day keeps it a signal, not a report.
      for (const j of jumps.slice(0, 5)) {
        const id = newId("unu");
        const row = await d
          .insert(schema.unusualAlerts)
          .values({
            id,
            orgId,
            kind,
            scope,
            subjectId: j.subjectId,
            subjectName: j.subjectName,
            recentEvents: j.recentEvents,
            recentShifts: j.recentShifts,
            baselineEvents: j.baselineEvents,
            baselineShifts: j.baselineShifts,
            week,
          })
          .onConflictDoNothing()
          .returning({ id: schema.unusualAlerts.id });
        if (!row[0]) continue;
        created++;
        const chiefs = scope === "scribe" ? dir.chiefsOfScribe(j.subjectId) : [];
        const title = `${kind === "call_outs" ? "Call-outs" : "Lateness"} jumped ${scope === "site" ? "at" : "for"} ${j.subjectName}`;
        const body = unusualSentence(kind, scope, j);
        await notify(env, { orgId, to: SENIOR_MANAGERS, kind: "unusual_pattern", title, body, link: "/today", dedupeKey: `unusual:${id}` });
        if (chiefs.length) await notify(env, { orgId, to: { userIds: chiefs }, kind: "unusual_pattern", title, body, link: "/today", dedupeKey: `unusual:${id}` });
      }
    }
  }
  return created;
}
