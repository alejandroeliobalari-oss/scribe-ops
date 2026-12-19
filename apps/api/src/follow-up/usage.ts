/**
 * Feature usage report (TRU2, docs/adr/0044): which pages each role opens. The browser sends one
 * view per person per page per day; the table keeps no more than that, and nothing leaves Roster.
 */
import { and, countDistinct, eq, gte, lt, max } from "drizzle-orm";
import { orgToday, USAGE_DAYS, USAGE_KEEP_DAYS, type FeatureUsageView, type PageViewInput, type UsageArea } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

const pv = schema.pageViews;

const daysAgo = (now: Date, n: number) => orgToday(new Date(now.getTime() - n * 86_400_000));

export async function recordView(env: Bindings, user: { orgId: string; userId: string; role: string }, input: PageViewInput, now = new Date()): Promise<void> {
  await db(env.DB)
    .insert(pv)
    .values({ orgId: user.orgId, userId: user.userId, role: user.role, area: input.area, page: input.page, day: orgToday(now) })
    .onConflictDoNothing();
}

export async function featureUsage(env: Bindings, orgId: string, now = new Date()): Promise<FeatureUsageView> {
  const from = daysAgo(now, USAGE_DAYS - 1);
  const d = db(env.DB);
  const where = and(eq(pv.orgId, orgId), gte(pv.day, from));
  const [rows, active] = await Promise.all([
    d
      .select({ area: pv.area, page: pv.page, role: pv.role, people: countDistinct(pv.userId), days: countDistinct(pv.day), lastSeen: max(pv.day) })
      .from(pv)
      .where(where)
      .groupBy(pv.area, pv.page, pv.role),
    d.select({ role: pv.role, people: countDistinct(pv.userId) }).from(pv).where(where).groupBy(pv.role),
  ]);
  return {
    from,
    rows: rows.map((r) => ({ area: r.area as UsageArea, page: r.page, role: r.role, people: Number(r.people), days: Number(r.days), lastSeen: r.lastSeen ?? from })),
    activeByRole: Object.fromEntries(active.map((r) => [r.role, Number(r.people)])),
  };
}

/** Nightly: drop rows older than 90 days. */
export async function purgeOldViews(env: Bindings, now = new Date()): Promise<void> {
  await db(env.DB).delete(pv).where(lt(pv.day, daysAgo(now, USAGE_KEEP_DAYS)));
}
