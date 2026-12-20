/**
 * Tomorrow risk check (CHF2, docs/adr/0047): every Shift on a day, with what could go wrong (still
 * open, not confirmed, new scribe, the Provider's first day, a Training Shift, overtime). The rules
 * are shiftRisks() in packages/shared/src/chief-ops.ts; this file only gathers the facts.
 */
import { and, eq, gte, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { addDays, countRisks, localDate, shiftRisks, weekOf, type RiskShift, type TomorrowRisks } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { getScheduleSettings } from "../shifts/warnings";
import { getChiefOpsSettings } from "./settings";
import { orgZone } from "../org-zone";

const { shifts, providers, sites, scribes, trainingShifts, shiftConfirmations } = schema;
const HOUR = 3_600_000;

/** In chunks: D1 caps bound parameters per statement. */
async function chunked<T>(ids: string[], fn: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 80) out.push(...(await fn(ids.slice(i, i + 80))));
  return out;
}

/** Shifts on a local date, for these Providers ("all" for senior roles). Drafts and cancelled ones are left out. */
async function shiftsOn(d: DB, orgId: string, date: string, providerIds: "all" | string[]) {
  const zone = await orgZone(d, orgId);
  if (providerIds !== "all" && !providerIds.length) return [];
  // Wide UTC window, then each Shift's own Site-local date decides.
  const from = new Date(Date.parse(`${date}T00:00:00Z`) - 14 * HOUR).toISOString();
  const to = new Date(Date.parse(`${date}T00:00:00Z`) + 38 * HOUR).toISOString();
  const rows = await d
    .select({
      id: shifts.id,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      status: shifts.status,
      providerId: shifts.providerId,
      scribeId: shifts.scribeId,
      timezone: sites.timezone,
      providerName: providers.name,
      siteName: sites.name,
      divisionId: providers.divisionId,
      scribeName: scribes.name,
      scribePhone: scribes.phone,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
    .where(and(eq(shifts.orgId, orgId), gte(shifts.startsAt, from), lt(shifts.startsAt, to), ne(shifts.status, "cancelled"), eq(shifts.draft, false)));
  return rows.filter((r) => localDate(r.startsAt, r.timezone || zone) === date && (providerIds === "all" || providerIds.includes(r.providerId)));
}

export async function risksOn(d: DB, orgId: string, date: string, providerIds: "all" | string[], now = new Date()): Promise<TomorrowRisks> {
  const zone = await orgZone(d, orgId);
  const list = await shiftsOn(d, orgId, date, providerIds);
  if (!list.length) return { date, shifts: [], counts: countRisks([]) };
  const settings = await getChiefOpsSettings(d, orgId);
  const { weeklyHoursLimit } = await getScheduleSettings(d, orgId);
  const scribeIds = [...new Set(list.flatMap((s) => (s.scribeId ? [s.scribeId] : [])))];
  const providerIdsHere = [...new Set(list.map((s) => s.providerId))];
  const ids = list.map((s) => s.id);
  const nowIso = now.toISOString();
  const dayStart = list.reduce((m, s) => (s.startsAt < m ? s.startsAt : m), list[0]!.startsAt);

  const [done, prior, training, confirmed] = await Promise.all([
    // Finished shifts per Scribe (new scribe: fewer than Settings "new scribe" shifts).
    chunked(scribeIds, (part) =>
      d
        .select({ scribeId: shifts.scribeId, n: sql<number>`count(*)` })
        .from(shifts)
        .where(and(eq(shifts.orgId, orgId), inArray(shifts.scribeId, part), eq(shifts.status, "assigned"), lt(shifts.endsAt, nowIso)))
        .groupBy(shifts.scribeId),
    ),
    // Earlier Shifts per Provider (none = the Provider's first day).
    chunked(providerIdsHere, (part) =>
      d
        .select({ providerId: shifts.providerId, n: sql<number>`count(*)` })
        .from(shifts)
        .where(and(eq(shifts.orgId, orgId), inArray(shifts.providerId, part), ne(shifts.status, "cancelled"), lt(shifts.startsAt, dayStart)))
        .groupBy(shifts.providerId),
    ),
    chunked(ids, (part) => d.select({ shiftId: trainingShifts.shiftId }).from(trainingShifts).where(inArray(trainingShifts.shiftId, part))),
    chunked(ids, (part) => d.select({ shiftId: shiftConfirmations.shiftId, scribeId: shiftConfirmations.scribeId }).from(shiftConfirmations).where(inArray(shiftConfirmations.shiftId, part))),
  ]);

  // Hours in each Shift's Sunday-to-Saturday week, per Scribe.
  const weekStart = weekOf(date);
  const weekFrom = new Date(Date.parse(`${weekStart}T00:00:00Z`) - 14 * HOUR).toISOString();
  const weekTo = new Date(Date.parse(`${addDays(weekStart, 7)}T00:00:00Z`) + 14 * HOUR).toISOString();
  const weekRows = await chunked(scribeIds, (part) =>
    d
      .select({ scribeId: shifts.scribeId, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .where(and(eq(shifts.orgId, orgId), inArray(shifts.scribeId, part), eq(shifts.status, "assigned"), gte(shifts.startsAt, weekFrom), lte(shifts.startsAt, weekTo))),
  );
  const weekHours = new Map<string, number>();
  for (const w of weekRows) {
    if (!w.scribeId || weekOf(localDate(w.startsAt, w.tz || zone)) !== weekStart) continue;
    weekHours.set(w.scribeId, (weekHours.get(w.scribeId) ?? 0) + (Date.parse(w.endsAt) - Date.parse(w.startsAt)) / HOUR);
  }

  const doneBy = new Map(done.map((r) => [r.scribeId, Number(r.n)]));
  const priorBy = new Map(prior.map((r) => [r.providerId, Number(r.n)]));
  const trainingSet = new Set(training.map((r) => r.shiftId));
  const confirmedBy = new Map(confirmed.map((r) => [r.shiftId, r.scribeId]));
  const confirmCutoff = addDays(localDate(now, zone), settings.confirmDaysAhead);

  const out: RiskShift[] = list.map((s) => {
    const assigned = s.status === "assigned" && !!s.scribeId;
    const asks = settings.confirmationsOn && assigned && date <= confirmCutoff;
    return {
      id: s.id,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      timezone: s.timezone || zone,
      providerName: s.providerName,
      siteName: s.siteName,
      divisionId: s.divisionId,
      scribeId: s.scribeId,
      scribeName: s.scribeName,
      scribePhone: s.scribePhone,
      risks: shiftRisks(
        {
          status: s.status,
          hasScribe: assigned,
          scribeShiftCount: s.scribeId ? (doneBy.get(s.scribeId) ?? 0) : null,
          providerPriorShifts: priorBy.get(s.providerId) ?? 0,
          isTraining: trainingSet.has(s.id),
          weekHours: s.scribeId ? (weekHours.get(s.scribeId) ?? 0) : 0,
          weeklyLimit: weeklyHoursLimit,
          confirmed: asks ? confirmedBy.get(s.id) === s.scribeId : null,
        },
        settings,
      ),
    };
  });
  out.sort((a, b) => b.risks.length - a.risks.length || a.startsAt.localeCompare(b.startsAt));
  return { date, shifts: out, counts: countRisks(out) };
}
