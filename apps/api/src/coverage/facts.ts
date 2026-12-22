/**
 * Loads what Smart Assign needs to rank every Scribe for a set of Shifts, in a fixed number of
 * queries however many Shifts or Scribes there are (D1 limits queries per request). The rules
 * are pure: shiftWarnings() and rankCandidates() in @scribe-ops/shared.
 */
import { and, eq, gte, inArray, isNotNull, lte, ne, sql } from "drizzle-orm";
import {
  COMMUTE_SAME_DAY_HOURS,
  homeDivision,
  pickupBlock,
  rankCandidates,
  shiftWarnings,
  sundayOf,
  wantsMoreHoursOn,
  zonedParts,
  shiftDay,
  type Candidate,
  type CandidateFacts,
  type ShiftNeeds,
  type WarningShift,
  effectiveNeeds,
  ruleMisses,
  ruleWarnings,
} from "@scribe-ops/shared";
import { publishedRules, ruleContext, ruleShift } from "../shift-rules/service";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { addDays, dateIn } from "../assistant/util";
import { shiftWhen } from "../activity/record";
import { getScheduleSettings } from "../shifts/warnings";
import { commuteMiles } from "../shift-tools/commute";
import { orgZone } from "../org-zone";

const { shifts, sites, providers, scribes, timeOffRequests: tor } = schema;
const DAY = 86_400_000;
/** Pairing history (PRO2) looks back this far. */
export const PAIRING_DAYS = 180;
/** A Scribe's home Division comes from their Shifts in this many days. */
const HOME_DIVISION_DAYS = 56;

export interface TargetShift {
  id: string;
  providerId: string;
  providerName: string;
  divisionId: string | null;
  siteId: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  /** For a Posted Shift: its poster, who is never a candidate for it. */
  holderScribeId?: string | null;
  /** For shift rules (docs/adr/0064): the Shift's or its Provider's language and gender, and remote. */
  needs?: ShiftNeeds;
  remote?: boolean;
}

export interface Ranker {
  /**
   * Every active Scribe ranked for this Shift, as if `extra` Shifts were also theirs (auto-draft)
   * and the Shifts in `without` were not (a swap gives one away).
   */
  rank(target: TargetShift, extra?: Map<string, WarningShift[]>, without?: ReadonlySet<string>): Candidate[];
  scribeName(id: string): string;
}

const hours = (s: { startsAt: string; endsAt: string }) => (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 3_600_000;

export async function loadRanker(env: Bindings, orgId: string, targets: TargetShift[]): Promise<Ranker> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const now = Date.now();
  const first = targets.length ? Math.min(...targets.map((t) => Date.parse(t.startsAt))) : now;
  const last = targets.length ? Math.max(...targets.map((t) => Date.parse(t.endsAt))) : now;
  const from = new Date(first - 8 * DAY).toISOString();
  const to = new Date(last + 8 * DAY).toISOString();
  const providerIds = [...new Set(targets.map((t) => t.providerId))];
  const targetIds = targets.map((t) => t.id);
  const pairSince = new Date(now - PAIRING_DAYS * DAY).toISOString();
  const homeSince = new Date(now - HOME_DIVISION_DAYS * DAY).toISOString();

  const [people, assigned, off, limits, trainings, pairs, homes, standby, prefs, requests] = await Promise.all([
    d
      .select({ id: scribes.id, name: scribes.name, active: scribes.active, soloFrom: scribes.soloFrom, onProbation: scribes.onProbation, lda: scribes.lastDayAvailable, isFloat: scribes.isFloat, moreHours: scribes.moreHours })
      .from(scribes)
      .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true))),
    d
      .select({ id: shifts.id, scribeId: shifts.scribeId, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone, provider: providers.name })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(shifts.orgId, orgId), isNotNull(shifts.scribeId), ne(shifts.status, "cancelled"), gte(shifts.endsAt, from), lte(shifts.startsAt, to))),
    d
      .select({ scribeId: tor.scribeId, startDate: tor.startDate, endDate: tor.endDate })
      .from(tor)
      .where(and(eq(tor.orgId, orgId), inArray(tor.status, ["finding_coverage", "approved"]), lte(tor.startDate, to.slice(0, 10)), gte(tor.endDate, from.slice(0, 10)))),
    getScheduleSettings(d, orgId),
    d
      .select({ scribeId: schema.siteTrainings.scribeId, siteId: schema.siteTrainings.siteId })
      .from(schema.siteTrainings)
      .innerJoin(scribes, eq(scribes.id, schema.siteTrainings.scribeId))
      .where(eq(scribes.orgId, orgId)),
    providerIds.length
      ? d
          .select({ providerId: shifts.providerId, scribeId: shifts.scribeId, n: sql<number>`count(*)` })
          .from(shifts)
          .where(and(eq(shifts.orgId, orgId), inArray(shifts.providerId, providerIds), eq(shifts.status, "assigned"), gte(shifts.startsAt, pairSince), sql`julianday(${shifts.startsAt}) < julianday('now')`))
          .groupBy(shifts.providerId, shifts.scribeId)
      : Promise.resolve([]),
    d
      .select({ scribeId: shifts.scribeId, divisionId: providers.divisionId, n: sql<number>`count(*)` })
      .from(shifts)
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "assigned"), isNotNull(providers.divisionId), gte(shifts.startsAt, homeSince)))
      .groupBy(shifts.scribeId, providers.divisionId),
    d
      .select({ scribeId: schema.standby.scribeId, date: schema.standby.date })
      .from(schema.standby)
      .where(and(eq(schema.standby.orgId, orgId), gte(schema.standby.date, from.slice(0, 10)), lte(schema.standby.date, to.slice(0, 10)))),
    providerIds.length
      ? d
          .select({ providerId: schema.providerScribePrefs.providerId, scribeId: schema.providerScribePrefs.scribeId, kind: schema.providerScribePrefs.kind })
          .from(schema.providerScribePrefs)
          .where(and(eq(schema.providerScribePrefs.orgId, orgId), inArray(schema.providerScribePrefs.providerId, providerIds)))
      : Promise.resolve([]),
    targetIds.length
      ? d
          .select({ shiftId: schema.shiftRequests.shiftId, scribeId: schema.shiftRequests.scribeId })
          .from(schema.shiftRequests)
          .where(and(inArray(schema.shiftRequests.shiftId, targetIds), eq(schema.shiftRequests.status, "pending")))
      : Promise.resolve([]),
  ]);

  // Shift rules (docs/adr/0064): a hard block rules a Scribe out; a warn rule shows as a warning
  // (ranking unchanged, since a manager may still assign them).
  const rules = await publishedRules(d, orgId);
  const rulesCtx = rules.length ? await ruleContext(d, orgId, rules, "active") : null;
  // Commute (PRO7): miles from each Scribe's home ZIP to each target Site, when both are known.
  const milesTo = await commuteMiles(env, orgId, [...new Set(targets.map((t) => t.siteId))]);
  const today = dateIn(new Date(), zone);
  const mineBy = new Map<string, WarningShift[]>();
  for (const s of assigned) {
    const timezone = s.tz || zone;
    const list = mineBy.get(s.scribeId!) ?? [];
    list.push({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, timezone, label: `${s.provider}, ${shiftWhen(s.startsAt, timezone)}` });
    mineBy.set(s.scribeId!, list);
  }
  // Each Scribe's Shifts by week (Sunday): a gap only needs the Scribe's Shifts that week and the
  // weeks either side (clashes, rest, hours), not their whole range. With hundreds of Scribes and
  // gaps, checking every Shift against every gap was the board's slowest part (docs/performance.md).
  const mineByWeek = new Map<string, Map<string, WarningShift[]>>();
  for (const [scribeId, list] of mineBy) {
    const weeks = new Map<string, WarningShift[]>();
    for (const s of list) {
      const w = sundayOf(shiftDay(s));
      const l = weeks.get(w);
      if (l) l.push(s);
      else weeks.set(w, [s]);
    }
    mineByWeek.set(scribeId, weeks);
  }
  const none: WarningShift[] = [];
  const near = (scribeId: string, week: string, around: [string, string]) => {
    const weeks = mineByWeek.get(scribeId);
    if (!weeks) return none;
    return [...(weeks.get(around[0]) ?? none), ...(weeks.get(week) ?? none), ...(weeks.get(around[1]) ?? none)];
  };
  const offBy = new Map<string, { startDate: string; endDate: string }[]>();
  for (const o of off) offBy.set(o.scribeId, [...(offBy.get(o.scribeId) ?? []), o]);
  const trained = new Set(trainings.map((t) => `${t.scribeId}|${t.siteId}`));
  const pairCount = new Map(pairs.map((p) => [`${p.providerId}|${p.scribeId}`, Number(p.n)]));
  const homeCounts = new Map<string, Map<string, number>>();
  for (const h of homes) {
    if (!h.scribeId || !h.divisionId) continue;
    const m = homeCounts.get(h.scribeId) ?? new Map<string, number>();
    m.set(h.divisionId, Number(h.n));
    homeCounts.set(h.scribeId, m);
  }
  const home = new Map([...homeCounts].map(([s, m]) => [s, homeDivision(m)]));
  const onStandby = new Set(standby.map((s) => `${s.scribeId}|${s.date}`));
  const pref = new Map(prefs.map((p) => [`${p.providerId}|${p.scribeId}`, p.kind]));
  const asked = new Set(requests.map((r) => `${r.shiftId}|${r.scribeId}`));
  const names = new Map(people.map((p) => [p.id, p.name]));

  return {
    scribeName: (id) => names.get(id) ?? "A scribe",
    rank(t, extra, without) {
      const candidate: WarningShift = { id: t.id, startsAt: t.startsAt, endsAt: t.endsAt, timezone: t.timezone };
      const day = zonedParts(t.startsAt, t.timezone).date;
      const week = sundayOf(day);
      const around: [string, string] = [addDays(week, -7), addDays(week, 7)];
      const rs = rulesCtx ? ruleShift(rulesCtx, { id: t.id, siteId: t.siteId, startsAt: t.startsAt, timezone: t.timezone, needs: t.needs, remote: t.remote }) : null!;
      const facts: CandidateFacts[] = people
        .filter((p) => p.id !== t.holderScribeId)
        .map((p) => {
          const others = [...near(p.id, week, around), ...(extra?.get(p.id) ?? [])].filter((s) => s.id !== t.id && !without?.has(s.id));
          const weekHours = others.filter((s) => sundayOf(shiftDay(s)) === week).reduce((a, s) => a + hours(s), 0);
          return {
            scribeId: p.id,
            name: p.name,
            blocked: pickupBlock(p, today),
            warnings: [
              ...shiftWarnings({ candidate, otherShifts: others, timeOff: offBy.get(p.id) ?? [], lastDayAvailable: p.lda, limits }),
              ...(rulesCtx ? ruleWarnings(ruleMisses(rules, rulesCtx.factsOf(p.id), rs, rulesCtx.names)) : []),
            ],
            pref: pref.get(`${t.providerId}|${p.id}`) ?? null,
            pairCount: pairCount.get(`${t.providerId}|${p.id}`) ?? 0,
            trainedAtSite: trained.has(`${p.id}|${t.siteId}`),
            onStandby: onStandby.has(`${p.id}|${day}`),
            weekHours,
            homeDivisionId: home.get(p.id) ?? null,
            requested: asked.has(`${t.id}|${p.id}`),
            isFloat: p.isFloat,
            commuteMiles: milesTo(p.id, t.siteId),
            wantsMoreHours: wantsMoreHoursOn(p.moreHours, day),
          };
        });
      const sameDay = Date.parse(t.startsAt) - Date.now() <= COMMUTE_SAME_DAY_HOURS * 3_600_000;
      return rankCandidates(facts, { providerName: t.providerName, divisionId: t.divisionId, sameDay });
    },
  };
}

/** One Shift as a TargetShift, or null when it isn't in the org. */
export async function loadTarget(env: Bindings, orgId: string, shiftId: string): Promise<TargetShift | null> {
  const rows = await loadTargets(env, orgId, [shiftId]);
  return rows[0] ?? null;
}

export async function loadTargets(env: Bindings, orgId: string, ids: string[]): Promise<TargetShift[]> {
  const zone = await orgZone(db(env.DB), orgId);
  if (!ids.length) return [];
  const rows = await db(env.DB)
    .select({
      id: shifts.id,
      providerId: shifts.providerId,
      providerName: providers.name,
      divisionId: providers.divisionId,
      siteId: shifts.siteId,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      tz: sites.timezone,
      status: shifts.status,
      scribeId: shifts.scribeId,
      remote: shifts.remote,
      language: shifts.language,
      genderPreference: shifts.genderPreference,
      pLanguage: providers.language,
      pGender: providers.genderPreference,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, ids)));
  return rows.map(({ tz, status, scribeId, language, genderPreference, pLanguage, pGender, ...r }) => ({
    ...r,
    timezone: tz || zone,
    holderScribeId: status === "assigned" ? scribeId : null,
    needs: effectiveNeeds({ language, genderPreference }, { language: pLanguage, genderPreference: pGender }),
  }));
}

