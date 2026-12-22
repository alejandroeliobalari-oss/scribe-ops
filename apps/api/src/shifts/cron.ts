/**
 * Daily calendar job (GENERATOR_CRON): runs the Shift generator, then reminds managers about
 * regular schedules that end soon (SCH15). Owned by workstream 3: Calendar and scheduling.
 */
import { inActiveCompany } from "../company/active";
import { and, eq, gte, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { DEFAULT_TIMEZONE, PATTERN_EXPIRY_NOTICE_DAYS, addDays, describeRepeat, shortDay } from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { dateIn } from "../assistant/util";
import { notify } from "../notifications/notify";
import { generateAll } from "./generate";
import { orgsWithZones } from "../org-zone";

export async function runGeneratorCron(env: Bindings, now = new Date()): Promise<void> {
  await generateAll(db(env.DB), undefined, now);
  await remindEndingPatterns(env, now);
  await tellScribesProviderEnding(env, now);
}

/** Regular Scribes hear this many days before their Provider's last day (PRO5). */
export const PROVIDER_ENDING_NOTICE_DAYS = 14;

/**
 * Provider end dates (PRO5, docs/adr/0025): the regular Scribes of a Provider whose last day is
 * within 14 days get one notice. One query for every org, one notify per Provider; deduped.
 */
/** Each company's today, from one read of every company's zone. */
async function todayByOrg(d: DB, now: Date): Promise<(orgId: string) => string> {
  const zones = new Map((await orgsWithZones(d)).map((o) => [o.id, o.tz]));
  return (orgId) => dateIn(now, zones.get(orgId) ?? DEFAULT_TIMEZONE);
}

/** A date window that holds "today .. today + days" for every zone (UTC date ± 1 day). */
function widened(now: Date, days: number): { from: string; to: string } {
  const utc = now.toISOString().slice(0, 10);
  return { from: addDays(utc, -1), to: addDays(utc, days + 1) };
}

export async function tellScribesProviderEnding(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  // One query for every company over a window a day wider each side, then each row is checked
  // against its own company's today (docs/adr/0068).
  const todayOf = await todayByOrg(d, now);
  const { from, to } = widened(now, PROVIDER_ENDING_NOTICE_DAYS);
  const p = schema.weeklyPatterns;
  const pr = schema.providers;
  const rows = await d
    .select({ orgId: pr.orgId, providerId: pr.id, provider: pr.name, endDate: pr.endDate, scribeId: p.scribeId, validUntil: p.validUntil })
    .from(pr)
    .innerJoin(p, eq(p.providerId, pr.id))
    .where(and(inActiveCompany(pr.orgId), gte(pr.endDate, from), lte(pr.endDate, to), isNotNull(p.scribeId), or(isNull(p.validUntil), gte(p.validUntil, from))));
  const byProvider = new Map<string, { orgId: string; provider: string; endDate: string; scribeIds: Set<string> }>();
  for (const r of rows) {
    const today = todayOf(r.orgId);
    if (r.endDate! < today || r.endDate! > addDays(today, PROVIDER_ENDING_NOTICE_DAYS) || (r.validUntil && r.validUntil < today)) continue;
    const g = byProvider.get(r.providerId) ?? { orgId: r.orgId, provider: r.provider, endDate: r.endDate!, scribeIds: new Set<string>() };
    g.scribeIds.add(r.scribeId!);
    byProvider.set(r.providerId, g);
  }
  let sent = 0;
  for (const [providerId, g] of byProvider) {
    sent += await notify(env, {
      orgId: g.orgId,
      to: { scribeIds: [...g.scribeIds] },
      kind: "provider_ending",
      title: `${g.provider}'s last day is ${shortDay(g.endDate)}`,
      body: "Your regular shifts with them stop after that day. Your Chief Scribe will talk to you about what's next.",
      link: "/",
      dedupeKey: `provider-ending:${providerId}:${g.endDate}`,
    });
  }
  return sent;
}

/**
 * One notification per regular schedule ending within PATTERN_EXPIRY_NOTICE_DAYS, to the
 * senior roles and the Chief Scribes of its Provider's Division. The dedupe key makes it once.
 */
export async function remindEndingPatterns(env: Bindings, now = new Date()): Promise<number> {
  const d = db(env.DB);
  const todayOf = await todayByOrg(d, now);
  const { from, to } = widened(now, PATTERN_EXPIRY_NOTICE_DAYS);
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
    .where(and(inActiveCompany(p.orgId), gte(p.validUntil, from), lte(p.validUntil, to)));
  let sent = 0;
  for (const row of ending) {
    const today = todayOf(row.orgId);
    if (!row.validUntil || row.validUntil < today || row.validUntil > addDays(today, PATTERN_EXPIRY_NOTICE_DAYS)) continue;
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
