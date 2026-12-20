/**
 * Shift Warnings: conflicts, time off, Last Day Available and overtime, for giving
 * Shifts to a Scribe. Loads the rows; the rules are shiftWarnings() in @scribe-ops/shared.
 */
import { and, eq, gte, lte, ne, inArray } from "drizzle-orm";
import {
  DEFAULT_SCHEDULE_SETTINGS,
  limitsFor,
  closureCovers,
  describeClosure,
  effectiveNeeds,
  gapMinutes,
  localDate,
  shiftWarnings,
  type ScheduleSettings,
  type ShiftNeeds,
  type ShiftWarning,
  type WarningShift,
} from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import type { Bindings } from "../env";

import { shiftWhen } from "../activity/record";
import { listClosures } from "./closures";
import { orgFlagOn } from "../ops/flags";
import { ruleWarningsFor } from "../shift-rules/service";
import { orgZone } from "../org-zone";

const { shifts, sites, providers, scribes, timeOffRequests: tor } = schema;
const DAY_MS = 86_400_000;

/**
 * A candidate Shift; siteId (when known) enables travel-time warnings, needs (the Shift's or
 * its Provider's language and gender preference) enables "needs" warnings.
 */
type Candidate = WarningShift & { siteId?: string; /** Virtual (remote) Shifts need no travel (SCH6). */ remote?: boolean; needs?: ShiftNeeds; /** Per-division overtime limits (ADM7) follow the Provider's Division. */ providerId?: string };

/** A Provider's language and gender preference, with a Shift's own overrides when given. */
export async function needsOf(d: DB, orgId: string, providerId: string | undefined, own: ShiftNeeds = {}): Promise<ShiftNeeds | undefined> {
  if (!providerId) return own.language || own.genderPreference ? own : undefined;
  const p = await d
    .select({ language: providers.language, genderPreference: providers.genderPreference })
    .from(providers)
    .where(and(eq(providers.id, providerId), eq(providers.orgId, orgId)))
    .get();
  return effectiveNeeds(own, p ?? {});
}

/** Settings > Schedule travel minutes between Sites (PRO7); null = off. */
async function travelMinutesOf(d: DB, orgId: string): Promise<number | null> {
  const row = await d.select({ m: schema.scheduleSettings.travelMinutes }).from(schema.scheduleSettings).where(eq(schema.scheduleSettings.orgId, orgId)).get();
  return row?.m ?? null;
}

/**
 * Travel time (PRO7): back-to-back Shifts at different Sites with less than `minutes` between
 * them. Overlaps are conflicts already, so only gaps of 0 or more count.
 */
export function travelWarnings(candidate: Candidate, others: (WarningShift & { siteId: string; siteName: string; remote?: boolean })[], minutes: number | null): ShiftWarning[] {
  if (!minutes || !candidate.siteId || candidate.remote) return [];
  const out: ShiftWarning[] = [];
  for (const o of others) {
    if (o.id === candidate.id || o.siteId === candidate.siteId || o.remote) continue;
    const gap = Math.min(
      ...[gapMinutes(o, candidate), gapMinutes(candidate, o)].filter((g) => g >= 0),
    );
    if (Number.isFinite(gap) && gap < minutes) {
      out.push({ kind: "travel", message: `Only ${gap} min to get to or from ${o.siteName} (${o.label ?? "another shift"}); Settings asks for ${minutes}` });
    }
  }
  return out;
}

export async function getScheduleSettings(d: DB, orgId: string): Promise<ScheduleSettings> {
  const row = await d.select().from(schema.scheduleSettings).where(eq(schema.scheduleSettings.orgId, orgId)).get();
  return row ? { weeklyHoursLimit: row.weeklyHoursLimit, dailyHoursLimit: row.dailyHoursLimit } : DEFAULT_SCHEDULE_SETTINGS;
}

/** Shifts by id with their Site timezone, as WarningShifts. */
async function loadShifts(d: DB, orgId: string, ids: string[]): Promise<Candidate[]> {
  const zone = await orgZone(d, orgId);
  if (!ids.length) return [];
  const rows = await d
    .select({
      id: shifts.id,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      tz: sites.timezone,
      siteId: shifts.siteId,
      remote: shifts.remote,
      providerId: shifts.providerId,
      language: shifts.language,
      genderPreference: shifts.genderPreference,
      pLanguage: providers.language,
      pGender: providers.genderPreference,
    })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, ids)));
  return rows.map((r) => ({
    id: r.id,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    timezone: r.tz || zone,
    siteId: r.siteId,
    remote: r.remote,
    providerId: r.providerId,
    needs: effectiveNeeds(r, { language: r.pLanguage, genderPreference: r.pGender }),
  }));
}

/**
 * Warnings for each candidate Shift if it went to this Scribe. Loads the Scribe's assigned
 * Shifts once, from 8 days before the earliest candidate to 8 days after the latest
 * (enough for a Sunday-to-Saturday week either side, in any timezone).
 */
export async function warningsForScribe(
  env: Bindings,
  orgId: string,
  scribeId: string,
  candidateIds: string[],
): Promise<Map<string, ShiftWarning[]>> {
  return warningsForCandidates(env, orgId, scribeId, await loadShifts(db(env.DB), orgId, candidateIds));
}

/** Same, for Shifts that may not exist yet (the calendar's edit dialog). */
export async function warningsForCandidates(
  env: Bindings,
  orgId: string,
  scribeId: string,
  candidates: Candidate[],
): Promise<Map<string, ShiftWarning[]>> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const out = new Map<string, ShiftWarning[]>();
  if (!candidates.length) return out;
  const first = Math.min(...candidates.map((c) => Date.parse(c.startsAt)));
  const last = Math.max(...candidates.map((c) => Date.parse(c.endsAt)));
  const from = new Date(first - 8 * DAY_MS).toISOString();
  const to = new Date(last + 8 * DAY_MS).toISOString();

  const [scribe, mine, off, limits, travel, weekly] = await Promise.all([
    d.select({ lda: scribes.lastDayAvailable }).from(scribes).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, orgId))).get(),
    d
      .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone, provider: providers.name, siteId: shifts.siteId, siteName: sites.name, remote: shifts.remote })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .where(and(eq(shifts.orgId, orgId), eq(shifts.scribeId, scribeId), ne(shifts.status, "cancelled"), gte(shifts.endsAt, from), lte(shifts.startsAt, to))),
    d
      .select({ startDate: tor.startDate, endDate: tor.endDate })
      .from(tor)
      .where(
        and(
          eq(tor.orgId, orgId),
          eq(tor.scribeId, scribeId),
          inArray(tor.status, ["finding_coverage", "approved"]),
          lte(tor.startDate, to.slice(0, 10)),
          gte(tor.endDate, from.slice(0, 10)),
        ),
      ),
    getScheduleSettings(d, orgId),
    travelMinutesOf(d, orgId),
    // Recurring Unavailability (OFF6): information only.
    d
      .select({ weekday: schema.recurringUnavailability.weekday, startTime: schema.recurringUnavailability.startTime, endTime: schema.recurringUnavailability.endTime })
      .from(schema.recurringUnavailability)
      .where(and(eq(schema.recurringUnavailability.orgId, orgId), eq(schema.recurringUnavailability.scribeId, scribeId))),
  ]);
  const otherShifts = mine.map((s) => {
    const timezone = s.tz || zone;
    return { id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, timezone, label: `${s.provider}, ${shiftWhen(s.startsAt, timezone)}`, siteId: s.siteId, siteName: s.siteName, remote: s.remote };
  });
  const divisionLimits = await divisionLimitsFor(env, orgId, candidates, limits);
  // Provider preferences, credentials, training (docs/adr/0064): from the org's shift rules.
  const ruled = await ruleWarningsFor(d, orgId, scribeId, candidates.map((c) => ({ id: c.id, siteId: c.siteId ?? "", startsAt: c.startsAt, timezone: c.timezone, needs: c.needs, remote: c.remote })));
  for (const candidate of candidates) {
    out.set(
      candidate.id,
      [
        ...shiftWarnings({ candidate, otherShifts, timeOff: off, lastDayAvailable: scribe?.lda ?? null,
          limits: divisionLimits.get(candidate.id) ?? limits,
          weeklyUnavailable: weekly,
        }),
        ...(ruled.get(candidate.id) ?? []),
        ...travelWarnings(candidate, otherShifts, travel),
      ],
    );
  }
  return out;
}

/** Warnings for one Shift going to one Scribe. */
export async function warningsFor(env: Bindings, orgId: string, scribeId: string, shiftId: string): Promise<ShiftWarning[]> {
  return (await warningsForScribe(env, orgId, scribeId, [shiftId])).get(shiftId) ?? [];
}

/** A Shift on a day a holiday, Site closure or Provider out of office covers (SCH4, SCH5). */
export async function closureWarnings(
  d: DB,
  orgId: string,
  s: { startsAt: string; timezone: string; siteId: string; providerId?: string },
): Promise<ShiftWarning[]> {
  const date = localDate(s.startsAt, s.timezone);
  const rows = await listClosures(d, orgId, { from: date, to: date });
  return rows
    .filter((c) => closureCovers(c, { date, siteId: s.siteId, providerId: s.providerId ?? "" }) && (c.providerId === null || !!s.providerId))
    .map((c) => ({ kind: "closed" as const, message: `${describeClosure(c)} on this day` }));
}

/**
 * Per-division settings (ADM7, workstream 8): a candidate whose Provider's Division has its own
 * overtime limits uses them, when the "division_settings" feature is on. Empty map otherwise.
 */
async function divisionLimitsFor(env: Bindings, orgId: string, candidates: Candidate[], org: ScheduleSettings): Promise<Map<string, ScheduleSettings>> {
  const out = new Map<string, ScheduleSettings>();
  const providerIds = [...new Set(candidates.flatMap((c) => (c.providerId ? [c.providerId] : [])))];
  if (!providerIds.length || !(await orgFlagOn(env, orgId, "division_settings"))) return out;
  const d = db(env.DB);
  const rows = await d
    .select({ providerId: providers.id, weekly: schema.divisionSettings.weeklyHoursLimit, daily: schema.divisionSettings.dailyHoursLimit })
    .from(providers)
    .innerJoin(schema.divisionSettings, eq(schema.divisionSettings.divisionId, providers.divisionId))
    .where(and(eq(providers.orgId, orgId), inArray(providers.id, providerIds)));
  const byProvider = new Map(rows.map((r) => [r.providerId, { weeklyHoursLimit: r.weekly, dailyHoursLimit: r.daily }]));
  for (const c of candidates) {
    const own = c.providerId ? byProvider.get(c.providerId) : undefined;
    if (own) out.set(c.id, limitsFor(org, own));
  }
  return out;
}
