/**
 * Daily calendar job (GENERATOR_CRON): runs the Shift generator, then reminds managers about
 * regular schedules that end soon (SCH15). Owned by workstream 3: Calendar and scheduling.
 */
import { and, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { PATTERN_EXPIRY_NOTICE_DAYS, addDays, describeRepeat } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { dateIn } from "../assistant/util";
import { notify } from "../notifications/notify";
import { generateAll } from "./generate";

export async function runGeneratorCron(env: Bindings, now = new Date()): Promise<void> {
  await generateAll(db(env.DB), undefined, now);
  await remindEndingPatterns(env, now);
}

/**
 * One notification per regular schedule ending within PATTERN_EXPIRY_NOTICE_DAYS, to the
 * senior roles and the Chief Scribes of its Provider's Division. The dedupe key makes it once.
 */
export async function remindEndingPatterns(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  const today = dateIn(now);
  const p = schema.weeklyPatterns;
  const ending = await d
    .select({
      id: p.id,
      orgId: p.orgId,
      validUntil: p.validUntil,
      weekdays: p.weekdays,
      repeat: p.repeat,
      everyWeeks: p.everyWeeks,
      monthWeeks: p.monthWeeks,
      provider: schema.providers.name,
      divisionId: schema.providers.divisionId,
      site: schema.sites.name,
    })
    .from(p)
    .innerJoin(schema.providers, eq(schema.providers.id, p.providerId))
    .innerJoin(schema.sites, eq(schema.sites.id, p.siteId))
    .where(and(gte(p.validUntil, today), lte(p.validUntil, addDays(today, PATTERN_EXPIRY_NOTICE_DAYS))));
  let sent = 0;
  for (const row of ending) {
    const seniors = await d
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.orgId, row.orgId), inArray(schema.users.role, ["account_manager", "senior_chief"]), isNull(schema.users.removedAt)));
    const chiefs = row.divisionId
      ? await d
          .select({ id: schema.users.id })
          .from(schema.managerDivisions)
          .innerJoin(schema.users, eq(schema.users.id, schema.managerDivisions.userId))
          .where(and(eq(schema.managerDivisions.divisionId, row.divisionId), eq(schema.users.role, "chief_scribe"), isNull(schema.users.removedAt)))
      : [];
    const userIds = [...new Set([...seniors, ...chiefs].map((u) => u.id))];
    if (!userIds.length) continue;
    sent += await notify(env, {
      orgId: row.orgId,
      to: { userIds },
      kind: "pattern_ending",
      title: `${row.provider}'s regular schedule ends ${row.validUntil}`,
      body: `${describeRepeat(row)} at ${row.site}. Extend it or no more shifts will be made after that day.`,
      link: "/?tab=patterns",
      dedupeKey: `pattern-ending:${row.id}:${row.validUntil}`,
    });
  }
  return sent;
}
