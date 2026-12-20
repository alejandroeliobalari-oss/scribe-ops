/**
 * The Coverage board (SCH7): every unfilled Shift in the chosen range (two weeks unless the manager
 * picks another, up to COVERAGE_RANGE.maxDays), by Division, with what was
 * done to fill it (OPE9), a suggested bonus (OPE8) and the best candidate (SCH8).
 */
import { and, desc, eq, gte, inArray, isNotNull, lte, or, sql, type SQL } from "drizzle-orm";
import { COVERAGE_RANGE, coverageWindow, effectiveNeeds, localDate, suggestIncentive, urgency, type CoverageBoard, type CoverageGap, type FilledShift } from "@scribe-ops/shared";
import { db, newId, schema } from "../db/client";
import type { Bindings } from "../env";
import { addDays, dateIn } from "../assistant/util";
import { loadRanker, type TargetShift } from "./facts";
import { published } from "../shifts/published";
import { orgZone } from "../org-zone";

const { shifts, sites, providers, scribes, divisions, coverageLog, users } = schema;
const DAY = 86_400_000;
export const BOARD_DAYS: number = COVERAGE_RANGE.defaultDays;
/** Most gaps the board lists; the soonest come first. */
const BOARD_LIMIT = 300;
/** Incentive suggestions learn from Shifts filled in this many days. */
const HISTORY_DAYS = 120;

/** Shift columns qualified, so they bind correctly inside subqueries (see routes/open-shifts.ts). */
const S = (col: string) => sql.raw(`"shifts"."${col}"`);
export const notOver = sql`julianday(${S("ends_at")}) > julianday('now')`;

/**
 * Unfilled: Open, or Posted for time off by a Scribe who still holds it (they need coverage).
 * Draft Shifts (docs/adr/0013) are not gaps until published.
 */
export const unfilled = and(
  published(),
  or(eq(shifts.status, "open"), and(eq(shifts.status, "assigned"), isNotNull(shifts.postedAt), isNotNull(shifts.timeOffRequestId))),
)!;

/**
 * Unfilled Shifts from now until `days` ahead; or, with `range`, every unfilled Shift starting
 * between those dates (UTC bounds widened a day each side: callers filter by the site's local date),
 * including ones already over, which went unfilled.
 */
export async function loadGapRows(env: Bindings, orgId: string, scope: SQL | undefined, days = BOARD_DAYS, limit = 200, range?: { from: string; to: string }) {
  const until = range ? `${addDays(range.to, 2)}T00:00:00.000Z` : new Date(Date.now() + days * DAY).toISOString();
  const when = range
    ? and(sql`julianday(${S("starts_at")}) >= julianday(${`${addDays(range.from, -1)}T00:00:00.000Z`})`, sql`julianday(${S("starts_at")}) < julianday(${until})`)
    : and(notOver, sql`julianday(${S("starts_at")}) <= julianday(${until})`);
  return db(env.DB)
    .select({
      id: shifts.id,
      providerId: shifts.providerId,
      providerName: providers.name,
      divisionId: providers.divisionId,
      divisionName: divisions.name,
      siteId: shifts.siteId,
      siteName: sites.name,
      siteTimezone: sites.timezone,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      openedAt: shifts.openedAt,
      createdAt: shifts.createdAt,
      fillMode: shifts.fillMode,
      incentiveCents: shifts.incentiveCents,
      status: shifts.status,
      holder: shifts.scribeId,
      holderName: scribes.name,
      remote: shifts.remote,
      language: shifts.language,
      genderPreference: shifts.genderPreference,
      pLanguage: providers.language,
      pGender: providers.genderPreference,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .leftJoin(divisions, eq(divisions.id, providers.divisionId))
    .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
    .where(and(eq(shifts.orgId, orgId), unfilled, when, scope))
    .orderBy(sql`julianday(${S("starts_at")})`)
    .limit(limit);
}
export type GapRow = Awaited<ReturnType<typeof loadGapRows>>[number];

export const toTarget = (g: GapRow): TargetShift => ({
  id: g.id,
  providerId: g.providerId,
  providerName: g.providerName,
  divisionId: g.divisionId,
  siteId: g.siteId,
  startsAt: g.startsAt,
  endsAt: g.endsAt,
  timezone: g.siteTimezone,
  holderScribeId: g.status === "assigned" ? g.holder : null,
  remote: g.remote,
  needs: effectiveNeeds(g, { language: g.pLanguage, genderPreference: g.pGender }),
});

export async function fillHistory(env: Bindings, orgId: string): Promise<FilledShift[]> {
  const since = new Date(Date.now() - HISTORY_DAYS * DAY).toISOString();
  const rows = await db(env.DB)
    .select({ siteId: shifts.siteId, startsAt: shifts.startsAt, openedAt: shifts.openedAt, filledAt: shifts.filledAt, incentiveCents: shifts.incentiveCents })
    .from(shifts)
    .where(and(eq(shifts.orgId, orgId), isNotNull(shifts.openedAt), isNotNull(shifts.filledAt), gte(shifts.startsAt, since)))
    .limit(2000);
  return rows.filter((r) => r.openedAt! <= r.filledAt!) as FilledShift[];
}

/** `query` is the request's ?days=, or ?from=&to= for a custom range (see coverageWindow). */
export async function buildBoard(
  env: Bindings,
  orgId: string,
  scope: SQL | undefined,
  query: { days?: unknown; from?: unknown; to?: unknown } = {},
): Promise<CoverageBoard> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const now = Date.now();
  const today = dateIn(new Date(), zone);
  const { from, to, days } = coverageWindow(query, today);
  const range = days == null ? { from, to } : undefined;
  let fetched = await loadGapRows(env, orgId, scope, days ?? BOARD_DAYS, BOARD_LIMIT + 1, range);
  const truncated = fetched.length > BOARD_LIMIT;
  if (range) {
    fetched = fetched.filter((r) => {
      const day = localDate(r.startsAt, r.siteTimezone || zone);
      return day >= from && day <= to;
    });
  }
  const rows = fetched.slice(0, BOARD_LIMIT);
  const isPast = (r: GapRow) => Date.parse(r.endsAt) <= now;
  const ids = rows.map((r) => r.id);

  const [log, reqCounts, history, standby, swaps] = await Promise.all([
    ids.length
      ? d
          .select({ shiftId: coverageLog.shiftId, kind: coverageLog.kind, at: coverageLog.createdAt, by: users.name })
          .from(coverageLog)
          .leftJoin(users, eq(users.id, coverageLog.userId))
          .where(and(eq(coverageLog.orgId, orgId), inArray(coverageLog.shiftId, ids)))
          .orderBy(desc(coverageLog.createdAt))
      : Promise.resolve([]),
    ids.length
      ? d
          .select({ shiftId: schema.shiftRequests.shiftId, n: sql<number>`count(*)` })
          .from(schema.shiftRequests)
          .where(and(inArray(schema.shiftRequests.shiftId, ids), eq(schema.shiftRequests.status, "pending")))
          .groupBy(schema.shiftRequests.shiftId)
      : Promise.resolve([]),
    fillHistory(env, orgId),
    d
      .select({ scribeId: schema.standby.scribeId, date: schema.standby.date, name: scribes.name })
      .from(schema.standby)
      .innerJoin(scribes, eq(scribes.id, schema.standby.scribeId))
      .where(and(eq(schema.standby.orgId, orgId), gte(schema.standby.date, from > today ? from : today), lte(schema.standby.date, to), eq(scribes.active, true))),
    d
      .select({ n: sql<number>`count(*)` })
      .from(schema.shiftSwaps)
      .innerJoin(shifts, eq(shifts.id, schema.shiftSwaps.fromShiftId))
      .where(and(eq(schema.shiftSwaps.orgId, orgId), eq(schema.shiftSwaps.status, "awaiting_manager"), scope))
      .get(),
  ]);

  const ranker = await loadRanker(env, orgId, rows.filter((r) => !isPast(r)).map(toTarget));
  const counts = new Map(reqCounts.map((r) => [r.shiftId, Number(r.n)]));
  const logBy = new Map<string, CoverageGap["history"]>();
  for (const l of log) logBy.set(l.shiftId, [...(logBy.get(l.shiftId) ?? []), { kind: l.kind, at: l.at, by: l.by ?? null }]);

  const gaps: CoverageGap[] = rows.map((r) => {
    const past = isPast(r);
    const best = past ? null : (ranker.rank(toTarget(r)).find((c) => c.eligible) ?? null);
    return {
      id: r.id,
      providerId: r.providerId,
      providerName: r.providerName,
      divisionId: r.divisionId,
      divisionName: r.divisionName,
      siteId: r.siteId,
      siteName: r.siteName,
      siteTimezone: r.siteTimezone,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      openedAt: r.openedAt ?? r.createdAt,
      fillMode: r.fillMode,
      incentiveCents: r.incentiveCents,
      postedBy: r.status === "assigned" ? r.holderName : null,
      requestCount: counts.get(r.id) ?? 0,
      urgency: urgency(r.startsAt, now),
      history: (logBy.get(r.id) ?? []).slice(0, 10),
      suggestion: past ? null : suggestIncentive({ siteId: r.siteId, startsAt: r.startsAt, incentiveCents: r.incentiveCents }, history, now),
      best: best ? { scribeId: best.scribeId, name: best.name, reasons: best.reasons.slice(0, 3) } : null,
      past,
    };
  });

  const standbyBy: CoverageBoard["standby"] = {};
  for (const s of standby) (standbyBy[s.date] ??= []).push({ scribeId: s.scribeId, name: s.name });
  return { from, to, days, gaps, truncated, standby: standbyBy, swapsAwaiting: Number(swaps?.n ?? 0) };
}

export async function logCoverage(env: Bindings, orgId: string, shiftIds: string[], kind: typeof coverageLog.$inferInsert.kind, userId: string | null) {
  if (!shiftIds.length) return;
  const d = db(env.DB);
  const rows = shiftIds.map((shiftId) => ({ id: newId("cvl"), orgId, shiftId, kind, userId }));
  for (let i = 0; i < rows.length; i += 10) await d.insert(coverageLog).values(rows.slice(i, i + 10));
}
