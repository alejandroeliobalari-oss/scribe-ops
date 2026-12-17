/** Settings > Time off rules (OFF2, OFF5) and pay period (POR4). Defaults until first saved. */
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { DEFAULT_TIME_OFF_RULES, parsePreferences, type Blackout, type ScribePreferences, type TimeOffRules } from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";

export async function getTimeOffRules(d: DB, orgId: string): Promise<TimeOffRules> {
  const row = await d.select().from(schema.timeOffRules).where(eq(schema.timeOffRules.orgId, orgId)).get();
  if (!row) return DEFAULT_TIME_OFF_RULES;
  return {
    advanceNoticeMonths: row.advanceNoticeMonths,
    callOutDays: row.callOutDays,
    payPeriodDays: row.payPeriodDays === 7 ? 7 : 14,
    payPeriodAnchor: row.payPeriodAnchor,
  };
}

/**
 * Scribes' preferred days, sites and hours (POR3), for ranking who to offer a Shift
 * (workstream 4 smart assign). Scribes with none stated get the empty preferences.
 */
export async function getPreferences(d: DB, orgId: string, scribeIds: string[]): Promise<Map<string, ScribePreferences>> {
  const out = new Map<string, ScribePreferences>();
  if (!scribeIds.length) return out;
  const rows = await d
    .select({ id: schema.scribes.id, preferences: schema.scribes.preferences })
    .from(schema.scribes)
    .where(and(eq(schema.scribes.orgId, orgId), inArray(schema.scribes.id, scribeIds)));
  for (const r of rows) out.set(r.id, parsePreferences(r.preferences));
  return out;
}

/** Blackout Dates (OFF3) overlapping [from, to], soonest first. */
export async function listBlackouts(d1: D1Database, orgId: string, from: string, to: string): Promise<Blackout[]> {
  const { blackoutDates: bo, divisions } = schema;
  return db(d1)
    .select({ id: bo.id, startDate: bo.startDate, endDate: bo.endDate, label: bo.label, divisionId: bo.divisionId, divisionName: divisions.name })
    .from(bo)
    .leftJoin(divisions, eq(divisions.id, bo.divisionId))
    .where(and(eq(bo.orgId, orgId), lte(bo.startDate, to), gte(bo.endDate, from)))
    .orderBy(asc(bo.startDate));
}
