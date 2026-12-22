/**
 * Time off impact preview (OFF1): for each Shift a request would take, who could cover it.
 * A candidate is an active Scribe who may pick up (not In Training or On Probation), has no
 * overlapping Shift and no time off that day. Overtime and Recurring Unavailability only
 * warn, as everywhere else. Scribes who meet the Provider's language and gender needs come
 * first, then best preference fit (POR3).
 */
import { and, eq, gte, inArray, lte, ne } from "drizzle-orm";
import {
  effectiveNeeds,
  needsFit,
  parsePreferences,
  pickupBlock,
  preferenceFit,
  shiftWarnings,
  type ImpactShift,
  type WarningShift,
} from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { dateIn} from "../assistant/util";
import { getScheduleSettings } from "../shifts/warnings";
import { orgZone } from "../org-zone";

const { shifts, sites, providers, scribes, timeOffRequests: tor, recurringUnavailability: ru } = schema;
const DAY_MS = 86_400_000;
const TOP = 3;

export async function coverageFor(d: DB, orgId: string, shiftIds: string[], requesterId: string | null): Promise<ImpactShift[]> {
  const zone = await orgZone(d, orgId);
  if (!shiftIds.length) return [];
  const targets = await d
    .select({
      id: shifts.id,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      siteId: shifts.siteId,
      tz: sites.timezone,
      siteName: sites.name,
      providerName: providers.name,
      scribeId: shifts.scribeId,
      coverer: scribes.name,
      language: shifts.language,
      genderPreference: shifts.genderPreference,
      pLanguage: providers.language,
      pGender: providers.genderPreference,
    })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
    .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, shiftIds)))
    .orderBy(shifts.startsAt);
  if (!targets.length) return [];

  const today = dateIn(new Date(), zone);
  const people = (
    await d
      .select({
        id: scribes.id,
        name: scribes.name,
        active: scribes.active,
        soloFrom: scribes.soloFrom,
        onProbation: scribes.onProbation,
        lda: scribes.lastDayAvailable,
        preferences: scribes.preferences,
        languages: scribes.languages,
        gender: scribes.gender,
      })
      .from(scribes)
      .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true)))
  ).filter((s) => s.id !== requesterId && !pickupBlock(s, today));

  const from = new Date(Math.min(...targets.map((t) => Date.parse(t.startsAt))) - 8 * DAY_MS).toISOString();
  const to = new Date(Math.max(...targets.map((t) => Date.parse(t.endsAt))) + 8 * DAY_MS).toISOString();
  const ids = people.map((p) => p.id);
  const [theirShifts, off, weekly, limits] = await Promise.all([
    ids.length
      ? d
          .select({ id: shifts.id, scribeId: shifts.scribeId, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone })
          .from(shifts)
          .innerJoin(sites, eq(sites.id, shifts.siteId))
          .where(and(eq(shifts.orgId, orgId), inArray(shifts.scribeId, ids), ne(shifts.status, "cancelled"), gte(shifts.endsAt, from), lte(shifts.startsAt, to)))
      : [],
    ids.length
      ? d
          .select({ scribeId: tor.scribeId, startDate: tor.startDate, endDate: tor.endDate })
          .from(tor)
          .where(
            and(
              eq(tor.orgId, orgId),
              inArray(tor.scribeId, ids),
              inArray(tor.status, ["finding_coverage", "approved"]),
              lte(tor.startDate, to.slice(0, 10)),
              gte(tor.endDate, from.slice(0, 10)),
            ),
          )
      : [],
    ids.length ? d.select().from(ru).where(and(eq(ru.orgId, orgId), inArray(ru.scribeId, ids))) : [],
    getScheduleSettings(d, orgId),
  ]);
  const group = <T extends { scribeId: string | null }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) if (r.scribeId) m.set(r.scribeId, [...(m.get(r.scribeId) ?? []), r]);
    return m;
  };
  const shiftsBy = group(theirShifts);
  const offBy = group(off);
  const weeklyBy = group(weekly);

  return targets.map((t) => {
    const candidate: WarningShift = { id: t.id, startsAt: t.startsAt, endsAt: t.endsAt, timezone: t.tz || zone };
    const needs = effectiveNeeds(t, { language: t.pLanguage, genderPreference: t.pGender });
    const coveredBy = t.scribeId && t.scribeId !== requesterId ? (t.coverer ?? "A scribe") : null;
    const free = people
      .map((p) => {
        const warnings = shiftWarnings({
          candidate,
          otherShifts: (shiftsBy.get(p.id) ?? []).map((s) => ({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, timezone: s.tz || zone })),
          timeOff: offBy.get(p.id) ?? [],
          lastDayAvailable: p.lda,
          limits,
          weeklyUnavailable: weeklyBy.get(p.id) ?? [],
          needs,
          traits: p,
        });
        if (warnings.some((w) => w.kind === "conflict" || w.kind === "time_off" || w.kind === "after_last_day")) return null;
        const fit = preferenceFit(parsePreferences(p.preferences), { startsAt: t.startsAt, endsAt: t.endsAt, siteId: t.siteId, siteTimezone: candidate.timezone });
        const meets = needsFit(p, needs).fits ? 1 : 0;
        return { scribeId: p.id, name: p.name, warnings: warnings.map((w) => w.message), fit: fit.score, meets };
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => b.meets - a.meets || b.fit - a.fit || a.warnings.length - b.warnings.length || a.name.localeCompare(b.name));
    return {
      id: t.id,
      providerName: t.providerName,
      siteName: t.siteName,
      siteTimezone: candidate.timezone,
      startsAt: t.startsAt,
      endsAt: t.endsAt,
      coveredBy,
      candidates: free.length,
      top: free.slice(0, TOP).map(({ fit: _fit, meets: _meets, ...c }) => c),
    };
  });
}
