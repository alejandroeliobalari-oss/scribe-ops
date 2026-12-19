/**
 * Shifts for you (SCR1, docs/adr/0049): what the portal's For you order needs beyond the pickup
 * list itself, in two queries: my stated preferences and how often I worked each Provider lately.
 * The scoring is pure: forYou() in @scribe-ops/shared.
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { parsePreferences, preferenceFit, type FitShift } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { PAIRING_DAYS } from "../coverage/facts";

export interface ForYouLoaded {
  /** Provider id to my worked Shifts with them in the last PAIRING_DAYS. */
  pastWith: Map<string, number>;
  /** preferenceFit score, or null when I stated no preferences. */
  fit(s: FitShift): number | null;
}

export async function forYouFacts(env: Bindings, orgId: string, scribeId: string, providerIds: string[]): Promise<ForYouLoaded> {
  const d = db(env.DB);
  const since = new Date(Date.now() - PAIRING_DAYS * 86_400_000).toISOString();
  const [me, past] = await Promise.all([
    d.select({ preferences: schema.scribes.preferences }).from(schema.scribes).where(and(eq(schema.scribes.id, scribeId), eq(schema.scribes.orgId, orgId))).get(),
    providerIds.length
      ? d
          .select({ providerId: schema.shifts.providerId, n: sql<number>`count(*)` })
          .from(schema.shifts)
          .where(
            and(
              eq(schema.shifts.orgId, orgId),
              eq(schema.shifts.scribeId, scribeId),
              eq(schema.shifts.status, "assigned"),
              inArray(schema.shifts.providerId, providerIds.slice(0, 90)),
              gte(schema.shifts.startsAt, since),
              sql`julianday(${schema.shifts.startsAt}) < julianday('now')`,
            ),
          )
          .groupBy(schema.shifts.providerId)
      : Promise.resolve([]),
  ]);
  const prefs = parsePreferences(me?.preferences);
  return {
    pastWith: new Map(past.map((p) => [p.providerId, Number(p.n)])),
    fit(s) {
      const f = preferenceFit(prefs, s);
      return f.stated ? f.score : null;
    },
  };
}
