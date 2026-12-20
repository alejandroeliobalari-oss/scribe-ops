/**
 * Scheduling and calendar, round two (workstream 1, docs/adr/0025): loads the rows for the
 * pre-publish check (SCH1), regular schedule health (SCH4, PRO5), the departure planner (SCH5),
 * suggested regular schedules (SCH8) and the coverage year view (SCH10). Every loader uses a
 * fixed number of queries however many Shifts or Scribes there are (D1 limits queries per
 * request); the rules are pure, in packages/shared/src/planning.ts.
 */
import { publishedRules, ruleContext, ruleShift } from "../shift-rules/service";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import {
  addDays,
  localDate,
  patternDates,
  patternSubject,
  prePublishCheck,
  ruleMisses,
  ruleWarnings,
  type ShiftWarning,
  scheduleHealth,
  suggestPatterns,
  weeksOfYear,
  zonedTimeToUtc,
  type CheckShift,
  type DeparturePlan,
  type HealthIssue,
  type PatternSuggestion,
  type PrePublishReport,
  type YearCoverage,
} from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { dateIn } from "../assistant/util";
import { shiftWhen } from "../activity/record";
import { getScheduleSettings } from "../shifts/warnings";
import { loadClosures, syncPattern, type SyncOutcome } from "../shifts/generate";
import { loadRanker, type TargetShift } from "../coverage/facts";
import { orgZone } from "../org-zone";

const { shifts, sites, providers, scribes, weeklyPatterns: wp, timeOffRequests: tor } = schema;
const DAY_MS = 86_400_000;

/** Time off that blocks work: approved, or approved-and-finding-coverage. */
async function timeOffBy(d: DB, orgId: string, from: string, to: string, scribeIds?: string[]) {
  const rows = await d
    .select({ scribeId: tor.scribeId, startDate: tor.startDate, endDate: tor.endDate })
    .from(tor)
    .where(and(eq(tor.orgId, orgId), inArray(tor.status, ["finding_coverage", "approved"]), lte(tor.startDate, to), gte(tor.endDate, from)));
  const out = new Map<string, { startDate: string; endDate: string }[]>();
  for (const r of rows) if (!scribeIds || scribeIds.includes(r.scribeId)) out.set(r.scribeId, [...(out.get(r.scribeId) ?? []), r]);
  return out;
}

async function trainedSet(d: DB, orgId: string): Promise<Set<string>> {
  const rows = await d
    .select({ scribeId: schema.siteTrainings.scribeId, siteId: schema.siteTrainings.siteId })
    .from(schema.siteTrainings)
    .innerJoin(scribes, eq(scribes.id, schema.siteTrainings.scribeId))
    .where(eq(scribes.orgId, orgId));
  return new Set(rows.map((r) => `${r.scribeId}|${r.siteId}`));
}

// ---------------------------------------------------------------------------
// SCH1 Pre-publish check

/** Every draft Shift on or before `through` (Site-local date) in the user's scope, checked. */
export async function prePublishReport(env: Bindings, orgId: string, through: string, scope?: SQL): Promise<PrePublishReport> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const rows = await d
    .select({
      id: shifts.id,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      tz: sites.timezone,
      scribeId: shifts.scribeId,
      scribeName: scribes.name,
      providerId: shifts.providerId,
      providerName: providers.name,
      siteId: shifts.siteId,
      siteName: sites.name,
      remote: shifts.remote,
    })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
    .where(and(eq(shifts.orgId, orgId), eq(shifts.draft, true), ne(shifts.status, "cancelled"), lte(shifts.startsAt, `${addDays(through, 2)}T00:00:00.000Z`), scope))
    .orderBy(asc(shifts.startsAt));
  const drafts: CheckShift[] = rows
    .map((r) => ({ ...r, timezone: r.tz || zone, label: `${r.providerName}, ${shiftWhen(r.startsAt, r.tz || zone)}` }))
    .filter((r) => localDate(r.startsAt, r.timezone) <= through);
  if (!drafts.length) return prePublishCheck({ through, drafts, assigned: [], timeOff: new Map(), lastDay: new Map(), trained: new Set(), avoid: new Set(), closures: [], limits: { weeklyHoursLimit: 40, dailyHoursLimit: null } });

  const scribeIds = [...new Set(drafts.flatMap((s) => (s.scribeId ? [s.scribeId] : [])))];
  const first = Math.min(...drafts.map((s) => Date.parse(s.startsAt)));
  const last = Math.max(...drafts.map((s) => Date.parse(s.endsAt)));
  const from = new Date(first - 8 * DAY_MS).toISOString();
  const to = new Date(last + 8 * DAY_MS).toISOString();
  const [assigned, timeOff, lda, trained, avoid, closures, limits] = await Promise.all([
    d
      .select({ id: shifts.id, scribeId: shifts.scribeId, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone, provider: providers.name })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(shifts.orgId, orgId), isNotNull(shifts.scribeId), ne(shifts.status, "cancelled"), gte(shifts.endsAt, from), lte(shifts.startsAt, to))),
    timeOffBy(d, orgId, from.slice(0, 10), to.slice(0, 10)),
    d.select({ id: scribes.id, lda: scribes.lastDayAvailable }).from(scribes).where(eq(scribes.orgId, orgId)),
    trainedSet(d, orgId),
    d
      .select({ providerId: schema.providerScribePrefs.providerId, scribeId: schema.providerScribePrefs.scribeId })
      .from(schema.providerScribePrefs)
      .where(and(eq(schema.providerScribePrefs.orgId, orgId), eq(schema.providerScribePrefs.kind, "avoid"))),
    loadClosures(d, orgId, addDays(from.slice(0, 10), -1), addDays(to.slice(0, 10), 1)),
    getScheduleSettings(d, orgId),
  ]);
  const involved = new Set(scribeIds);
  // Shift rules (docs/adr/0064) on credentials and training. Site training already has its own
  // line here, and provider preferences never showed in this check, so those stay out.
  const rules = (await publishedRules(d, orgId)).filter((r) => r.kind === "credential" || r.kind === "training");
  const ruled = new Map<string, ShiftWarning[]>();
  if (rules.length) {
    const ctx = await ruleContext(d, orgId, rules, scribeIds);
    for (const s of drafts) if (s.scribeId) ruled.set(s.id, ruleWarnings(ruleMisses(rules, ctx.factsOf(s.scribeId), ruleShift(ctx, { id: s.id, siteId: s.siteId, startsAt: s.startsAt, timezone: s.timezone, remote: s.remote }), ctx.names)));
  }
  return prePublishCheck({
    rules: ruled,
    through,
    drafts,
    assigned: assigned
      .filter((s) => involved.has(s.scribeId!))
      .map((s) => ({ id: s.id, scribeId: s.scribeId!, startsAt: s.startsAt, endsAt: s.endsAt, timezone: s.tz || zone, label: `${s.provider}, ${shiftWhen(s.startsAt, s.tz || zone)}` })),
    timeOff,
    lastDay: new Map(lda.map((s) => [s.id, s.lda])),
    trained,
    avoid: new Set(avoid.map((a) => `${a.providerId}|${a.scribeId}`)),
    closures,
    limits,
  });
}

// ---------------------------------------------------------------------------
// Regular schedules with names

async function patternRows(d: DB, orgId: string, scope?: SQL) {
  const rows = await d
    .select({
      id: wp.id,
      providerId: wp.providerId,
      providerName: providers.name,
      divisionId: providers.divisionId,
      siteId: wp.siteId,
      siteName: sites.name,
      tz: sites.timezone,
      scribeId: wp.scribeId,
      weekdays: wp.weekdays,
      repeat: wp.repeat,
      everyWeeks: wp.everyWeeks,
      monthWeeks: wp.monthWeeks,
      startTime: wp.startTime,
      endTime: wp.endTime,
      validFrom: wp.validFrom,
      validUntil: wp.validUntil,
      remote: wp.remote,
    })
    .from(wp)
    .innerJoin(providers, eq(providers.id, wp.providerId))
    .innerJoin(sites, eq(sites.id, wp.siteId))
    .where(and(eq(wp.orgId, orgId), scope))
    .orderBy(asc(providers.name), asc(wp.startTime));
  return rows;
}

// ---------------------------------------------------------------------------
// SCH4 Regular schedule health (+ PRO5)

export async function healthReport(env: Bindings, orgId: string, scope?: { patterns?: SQL; providers?: SQL }, now = new Date()): Promise<HealthIssue[]> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const today = dateIn(now, zone);
  const [patterns, people, trained, timeOff, provs, trainedPerProvider] = await Promise.all([
    patternRows(d, orgId, scope?.patterns),
    d.select({ id: scribes.id, name: scribes.name, lda: scribes.lastDayAvailable, confirmed: scribes.ldaConfirmedAt }).from(scribes).where(eq(scribes.orgId, orgId)),
    trainedSet(d, orgId),
    timeOffBy(d, orgId, today, addDays(today, 70)),
    d
      .select({ id: providers.id, name: providers.name, startDate: providers.startDate, endDate: providers.endDate })
      .from(providers)
      .where(and(eq(providers.orgId, orgId), scope?.providers, sql`(${providers.startDate} IS NOT NULL OR ${providers.endDate} IS NOT NULL)`)),
    // Active Scribes trained at any of each Provider's Sites.
    d
      .select({ providerId: schema.providerSites.providerId, n: sql<number>`count(distinct ${schema.siteTrainings.scribeId})` })
      .from(schema.providerSites)
      .innerJoin(schema.siteTrainings, eq(schema.siteTrainings.siteId, schema.providerSites.siteId))
      .innerJoin(scribes, eq(scribes.id, schema.siteTrainings.scribeId))
      .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true)))
      .groupBy(schema.providerSites.providerId),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const trainedN = new Map(trainedPerProvider.map((r) => [r.providerId, Number(r.n)]));
  return scheduleHealth({
    today,
    patterns: patterns.map((p) => ({ ...p, scribeName: p.scribeId ? (names.get(p.scribeId) ?? null) : null })),
    scribes: new Map(people.map((p) => [p.id, { lastDayAvailable: p.lda, ldaConfirmed: !!p.confirmed }])),
    trained,
    timeOff,
    providers: provs.map((p) => ({ ...p, trainedScribes: trainedN.get(p.id) ?? 0 })),
  });
}

// ---------------------------------------------------------------------------
// SCH5 Departure replacement planner

/** Scribes with a Last Day Available ahead and the regular schedules they hold after it, each with a proposed replacement. */
export async function departurePlans(env: Bindings, orgId: string, scope?: SQL, now = new Date()): Promise<DeparturePlan[]> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const today = dateIn(now, zone);
  const leaving = await d
    .select({ id: scribes.id, name: scribes.name, lda: scribes.lastDayAvailable, confirmed: scribes.ldaConfirmedAt })
    .from(scribes)
    .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true), isNotNull(scribes.lastDayAvailable), gte(scribes.lastDayAvailable, today)))
    .orderBy(asc(scribes.lastDayAvailable));
  if (!leaving.length) return [];
  const ids = leaving.map((s) => s.id);
  const patterns = (await patternRows(d, orgId, and(inArray(wp.scribeId, ids), scope))).filter((p) => {
    const lda = leaving.find((s) => s.id === p.scribeId)!.lda!;
    return !p.validUntil || p.validUntil > lda;
  });
  // One target per pattern: its first Shift after the last day (within a year).
  const targets: (TargetShift & { patternId: string; from: string; date: string | null })[] = patterns.map((p) => {
    const from = addDays(leaving.find((s) => s.id === p.scribeId)!.lda!, 1);
    const date = patternDates(p, from, addDays(from, 365))[0] ?? null;
    const tz = p.tz || zone;
    const day = date ?? from;
    const startsAt = new Date(`${day}T12:00:00Z`).toISOString();
    return {
      id: `pattern:${p.id}`,
      patternId: p.id,
      from,
      date,
      providerId: p.providerId,
      providerName: p.providerName,
      divisionId: p.divisionId,
      siteId: p.siteId,
      // Wall-clock times are approximate here (the ranker only needs the day and length).
      startsAt: date ? zoned(date, p.startTime, tz) : startsAt,
      endsAt: date ? zoned(p.endTime <= p.startTime ? addDays(date, 1) : date, p.endTime, tz) : startsAt,
      timezone: tz,
      holderScribeId: p.scribeId,
    };
  });
  const ranker = targets.length ? await loadRanker(env, orgId, targets.filter((t) => t.date)) : null;
  return leaving.map((s) => ({
    scribeId: s.id,
    name: s.name,
    lastDayAvailable: s.lda!,
    confirmed: !!s.confirmed,
    patterns: targets
      .filter((t) => t.holderScribeId === s.id)
      .map((t) => {
        const p = patterns.find((x) => x.id === t.patternId)!;
        const ranked = t.date && ranker ? ranker.rank(t).filter((c) => c.eligible && c.scribeId !== s.id && !leaving.some((l) => l.id === c.scribeId && l.lda! < (t.date ?? ""))) : [];
        const best = ranked.find((c) => !c.warnings.some((w) => w.kind === "conflict")) ?? null;
        return {
          patternId: t.patternId,
          subject: patternSubject(p),
          from: t.from,
          nextDate: t.date,
          proposal: best ? { scribeId: best.scribeId, name: best.name, reasons: best.reasons.slice(0, 3), warnings: best.warnings } : null,
          alternatives: ranked.filter((c) => c.scribeId !== best?.scribeId).slice(0, 4).map((c) => ({ scribeId: c.scribeId, name: c.name })),
        };
      }),
  })).filter((p) => p.patterns.length);
}

const zoned = (date: string, time: string, tz: string) => zonedTimeToUtc(date, time, tz);

type PatternRow = typeof wp.$inferSelect;

/**
 * Hands a regular schedule to a new Scribe from the day after the departing Scribe's last day:
 * the old schedule ends on the last day and a copy starts the next day with the new Scribe
 * (null = Open Shifts). Shifts already changed by hand stay as they are.
 */
export async function applyReplacement(d: DB, orgId: string, pattern: PatternRow, lastDay: string, scribeId: string | null): Promise<{ ended: SyncOutcome; started: SyncOutcome; newPatternId: string }> {
  const from = addDays(lastDay, 1);
  const [ended] = await d.update(wp).set({ validUntil: lastDay }).where(and(eq(wp.id, pattern.id), eq(wp.orgId, orgId))).returning();
  const endedSync = await syncPattern(d, ended!, { previous: pattern });
  const { createdAt: _c, ...rest } = pattern;
  const [row] = await d
    .insert(wp)
    .values({ ...rest, id: newId("pat"), scribeId, validFrom: pattern.validFrom > from ? pattern.validFrom : from })
    .returning();
  const started = await syncPattern(d, row!);
  return { ended: endedSync, started, newPatternId: row!.id };
}

// ---------------------------------------------------------------------------
// SCH8 Suggest a regular schedule

/** One-off Shifts from 6 weeks back to 8 weeks ahead, checked for weekly repeats. */
export async function patternSuggestions(env: Bindings, orgId: string, scope?: { shifts?: SQL; patterns?: SQL }, now = new Date()): Promise<PatternSuggestion[]> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const today = dateIn(now, zone);
  const from = `${addDays(today, -43)}T00:00:00.000Z`;
  const to = `${addDays(today, 57)}T00:00:00.000Z`;
  const [rows, patterns, dismissed] = await Promise.all([
    d
      .select({
        id: shifts.id,
        providerId: shifts.providerId,
        providerName: providers.name,
        siteId: shifts.siteId,
        siteName: sites.name,
        scribeId: shifts.scribeId,
        scribeName: scribes.name,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
        tz: sites.timezone,
        remote: shifts.remote,
      })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
      .where(and(eq(shifts.orgId, orgId), isNull(shifts.patternId), ne(shifts.status, "cancelled"), gte(shifts.startsAt, from), lte(shifts.startsAt, to), scope?.shifts)),
    d
      .select({ providerId: wp.providerId, siteId: wp.siteId, weekdays: wp.weekdays, startTime: wp.startTime, endTime: wp.endTime, validUntil: wp.validUntil })
      .from(wp)
      .where(eq(wp.orgId, orgId)),
    d.select({ key: schema.patternSuggestionDismissals.key }).from(schema.patternSuggestionDismissals).where(eq(schema.patternSuggestionDismissals.orgId, orgId)),
  ]);
  return suggestPatterns(
    rows.map((r) => ({ ...r, tz: r.tz || zone })),
    patterns,
    today,
    new Set(dismissed.map((x) => x.key)),
  );
}

/**
 * Turns a suggestion into a regular schedule. The one-off Shifts on or after its start join the
 * new schedule (keyed by their slot), so the generator doesn't make a second Shift those days.
 */
export async function acceptSuggestion(d: DB, orgId: string, s: PatternSuggestion, scribeId: string | null): Promise<{ patternId: string; sync: SyncOutcome }> {
  const id = newId("pat");
  const [row] = await d
    .insert(wp)
    .values({
      id,
      orgId,
      providerId: s.providerId,
      siteId: s.siteId,
      weekdays: [s.weekday],
      repeat: "weekly",
      everyWeeks: 1,
      monthWeeks: [],
      startTime: s.startTime,
      endTime: s.endTime,
      scribeId,
      validFrom: s.validFrom,
      validUntil: null,
      remote: s.remote,
    })
    .returning();
  if (s.shiftIds.length) {
    const stmts = s.shiftIds.map((sid) =>
      d
        .update(shifts)
        .set({ patternId: id, patternStartsAt: sql`${shifts.startsAt}` })
        .where(and(eq(shifts.orgId, orgId), eq(shifts.id, sid), isNull(shifts.patternId))),
    );
    await d.batch(stmts as [(typeof stmts)[number], ...(typeof stmts)[number][]]);
  }
  return { patternId: id, sync: await syncPattern(d, row!) };
}

export async function dismissSuggestion(d: DB, orgId: string, key: string): Promise<void> {
  await d.insert(schema.patternSuggestionDismissals).values({ orgId, key }).onConflictDoNothing();
}

// ---------------------------------------------------------------------------
// SCH10 Coverage year view

/** Shifts per Provider per calendar week (Monday start, org timezone) for a year, with how many had a Scribe. */
export async function yearCoverage(env: Bindings, orgId: string, year: number, scope?: SQL): Promise<YearCoverage> {
  const d = db(env.DB);
  const weeks = weeksOfYear(year);
  const from = `${addDays(weeks[0]!, -1)}T00:00:00.000Z`;
  const to = `${addDays(weeks[weeks.length - 1]!, 8)}T00:00:00.000Z`;
  // Week start computed in SQL on the UTC day: close enough for a year view (a late-evening Sunday Shift may land a week off).
  const weekStart = sql<string>`date(${shifts.startsAt}, '-' || ((cast(strftime('%w', ${shifts.startsAt}) as integer) + 6) % 7) || ' days')`;
  const [rows, provs] = await Promise.all([
    d
      .select({ providerId: shifts.providerId, week: weekStart, total: sql<number>`count(*)`, assigned: sql<number>`sum(case when ${shifts.scribeId} is not null then 1 else 0 end)` })
      .from(shifts)
      .where(and(eq(shifts.orgId, orgId), ne(shifts.status, "cancelled"), gte(shifts.startsAt, from), lte(shifts.startsAt, to), scope))
      .groupBy(shifts.providerId, weekStart),
    d.select({ id: providers.id, name: providers.name, divisionId: providers.divisionId }).from(providers).where(and(eq(providers.orgId, orgId), scope)).orderBy(asc(providers.name)),
  ]);
  const inYear = new Set(weeks);
  const cells = new Map<string, Record<string, { total: number; assigned: number }>>();
  for (const r of rows) {
    if (!inYear.has(r.week)) continue;
    const m = cells.get(r.providerId) ?? {};
    m[r.week] = { total: Number(r.total), assigned: Number(r.assigned) };
    cells.set(r.providerId, m);
  }
  return { year, weeks, providers: provs.map((p) => ({ ...p, cells: cells.get(p.id) ?? {} })).filter((p) => Object.keys(p.cells).length) };
}
