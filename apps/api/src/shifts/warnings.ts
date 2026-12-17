/**
 * Shift Warnings: conflicts, time off, Last Day Available and overtime, for giving
 * Shifts to a Scribe. Loads the rows; the rules are shiftWarnings() in @scribe-ops/shared.
 */
import { and, eq, gte, lte, ne, inArray } from "drizzle-orm";
import {
  DEFAULT_SCHEDULE_SETTINGS,
  shiftWarnings,
  type ScheduleSettings,
  type ShiftWarning,
  type WarningShift,
} from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { ORG_TIMEZONE } from "../assistant/util";
import { shiftWhen } from "../activity/record";

const { shifts, sites, providers, scribes, timeOffRequests: tor } = schema;
const DAY_MS = 86_400_000;

export async function getScheduleSettings(d: DB, orgId: string): Promise<ScheduleSettings> {
  const row = await d.select().from(schema.scheduleSettings).where(eq(schema.scheduleSettings.orgId, orgId)).get();
  return row ? { weeklyHoursLimit: row.weeklyHoursLimit, dailyHoursLimit: row.dailyHoursLimit } : DEFAULT_SCHEDULE_SETTINGS;
}

/** Shifts by id with their Site timezone, as WarningShifts. */
async function loadShifts(d: DB, orgId: string, ids: string[]): Promise<WarningShift[]> {
  if (!ids.length) return [];
  const rows = await d
    .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone })
    .from(shifts)
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(and(eq(shifts.orgId, orgId), inArray(shifts.id, ids)));
  return rows.map((r) => ({ id: r.id, startsAt: r.startsAt, endsAt: r.endsAt, timezone: r.tz || ORG_TIMEZONE }));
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
  candidates: WarningShift[],
): Promise<Map<string, ShiftWarning[]>> {
  const d = db(env.DB);
  const out = new Map<string, ShiftWarning[]>();
  if (!candidates.length) return out;
  const first = Math.min(...candidates.map((c) => Date.parse(c.startsAt)));
  const last = Math.max(...candidates.map((c) => Date.parse(c.endsAt)));
  const from = new Date(first - 8 * DAY_MS).toISOString();
  const to = new Date(last + 8 * DAY_MS).toISOString();

  const [scribe, mine, off, limits, weekly] = await Promise.all([
    d.select({ lda: scribes.lastDayAvailable }).from(scribes).where(and(eq(scribes.id, scribeId), eq(scribes.orgId, orgId))).get(),
    d
      .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, tz: sites.timezone, provider: providers.name })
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
    // Recurring Unavailability (OFF6): information only.
    d
      .select({ weekday: schema.recurringUnavailability.weekday, startTime: schema.recurringUnavailability.startTime, endTime: schema.recurringUnavailability.endTime })
      .from(schema.recurringUnavailability)
      .where(and(eq(schema.recurringUnavailability.orgId, orgId), eq(schema.recurringUnavailability.scribeId, scribeId))),
  ]);
  const otherShifts: WarningShift[] = mine.map((s) => {
    const timezone = s.tz || ORG_TIMEZONE;
    return { id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, timezone, label: `${s.provider}, ${shiftWhen(s.startsAt, timezone)}` };
  });
  for (const candidate of candidates) {
    out.set(
      candidate.id,
      shiftWarnings({ candidate, otherShifts, timeOff: off, lastDayAvailable: scribe?.lda ?? null, limits, weeklyUnavailable: weekly }),
    );
  }
  return out;
}

/** Warnings for one Shift going to one Scribe. */
export async function warningsFor(env: Bindings, orgId: string, scribeId: string, shiftId: string): Promise<ShiftWarning[]> {
  return (await warningsForScribe(env, orgId, scribeId, [shiftId])).get(shiftId) ?? [];
}
