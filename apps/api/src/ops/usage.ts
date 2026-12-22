/**
 * Free-plan limits watch (OPS2, docs/adr/0032). Today's usage against the daily free caps in
 * USAGE_LIMITS (packages/shared/src/admin-health.ts), stored per UTC day in usage_daily:
 * - Gmail sends: counted by Roster itself (countUsage in email/gmail.ts sendEmail), per org.
 * - D1 rows read and written, Worker requests: read hourly from Cloudflare's GraphQL Analytics
 *   API for the whole account, only when CLOUDFLARE_API_TOKEN (Account Analytics: Read) and
 *   CLOUDFLARE_ACCOUNT_ID are set. Without them those rows show "not connected".
 * At 80% of a cap there is one notification a day (runLimitsWatch says who gets it).
 */
import { and, eq, sql } from "drizzle-orm";
import { USAGE_LIMITS, USAGE_METRICS, USAGE_WARN_AT, type UsageMetric, type UsageView } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { errorMessage } from "./errors";
import { orgRowsForRun } from "./org-batch";
import { alertStaff } from "../owner/alerts";

export const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);
const ACCOUNT = "";
const CF_ERROR = "cloudflare_error";

/** Adds to today's count. Never throws: counting must not break the thing being counted. */
export async function countUsage(env: Bindings, orgId: string, metric: UsageMetric, by = 1, now = new Date()): Promise<void> {
  try {
    const t = schema.usageDaily;
    const at = now.toISOString();
    await db(env.DB)
      .insert(t)
      .values({ day: utcDay(now), metric, orgId, value: by, updatedAt: at })
      .onConflictDoUpdate({ target: [t.day, t.metric, t.orgId], set: { value: sql`${t.value} + ${by}`, updatedAt: at } });
  } catch (err) {
    console.warn("usage not counted", errorMessage(err));
  }
}

async function setUsage(env: Bindings, metric: string, value: number, now: Date, orgId = ACCOUNT): Promise<void> {
  const t = schema.usageDaily;
  const at = now.toISOString();
  await db(env.DB)
    .insert(t)
    .values({ day: utcDay(now), metric, orgId, value, updatedAt: at })
    .onConflictDoUpdate({ target: [t.day, t.metric, t.orgId], set: { value, updatedAt: at } });
}

export const cloudflareConnected = (env: Bindings) => !!(env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID);

/** The GraphQL query for one UTC day, account-wide (the free caps are per account). */
export function cloudflareUsageQuery(day: string): string {
  return `query ($account: string!) { viewer { accounts(filter: { accountTag: $account }) {
    d1AnalyticsAdaptiveGroups(limit: 10000, filter: { date_geq: "${day}", date_leq: "${day}" }) { sum { rowsRead rowsWritten } }
    workersInvocationsAdaptive(limit: 10000, filter: { datetime_geq: "${day}T00:00:00Z", datetime_leq: "${day}T23:59:59Z" }) { sum { requests } }
  } } }`;
}

interface CfGroups {
  d1AnalyticsAdaptiveGroups?: { sum: { rowsRead?: number; rowsWritten?: number } }[];
  workersInvocationsAdaptive?: { sum: { requests?: number } }[];
}

/** Sums Cloudflare's groups; exported for tests. */
export function sumCloudflare(acc: CfGroups): Record<"d1_rows_read" | "d1_rows_written" | "worker_requests", number> {
  const d1 = acc.d1AnalyticsAdaptiveGroups ?? [];
  const w = acc.workersInvocationsAdaptive ?? [];
  return {
    d1_rows_read: d1.reduce((n, g) => n + (g.sum.rowsRead ?? 0), 0),
    d1_rows_written: d1.reduce((n, g) => n + (g.sum.rowsWritten ?? 0), 0),
    worker_requests: w.reduce((n, g) => n + (g.sum.requests ?? 0), 0),
  };
}

/** Reads today's account usage from Cloudflare and stores it. Records a short error instead of throwing. */
export async function refreshCloudflareUsage(env: Bindings, now = new Date(), fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!cloudflareConnected(env)) return false;
  try {
    const res = await fetcher("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ query: cloudflareUsageQuery(utcDay(now)), variables: { account: env.CLOUDFLARE_ACCOUNT_ID } }),
    });
    const json = (await res.json()) as { data?: { viewer?: { accounts?: CfGroups[] } }; errors?: { message: string }[] | null };
    if (!res.ok || json.errors?.length) throw new Error(json.errors?.[0]?.message ?? `Cloudflare answered ${res.status}`);
    const acc = json.data?.viewer?.accounts?.[0];
    if (!acc) throw new Error("Cloudflare returned no account: check CLOUDFLARE_ACCOUNT_ID");
    const sums = sumCloudflare(acc);
    for (const [metric, value] of Object.entries(sums)) await setUsage(env, metric, value, now);
    await db(env.DB).delete(schema.usageDaily).where(and(eq(schema.usageDaily.day, utcDay(now)), eq(schema.usageDaily.metric, CF_ERROR)));
    return true;
  } catch (err) {
    console.warn("cloudflare usage", errorMessage(err));
    // A side row tells the page the last read failed (details are in Workers Logs).
    await setUsage(env, CF_ERROR, 1, now).catch(() => undefined);
    return false;
  }
}

export async function usageView(env: Bindings, orgId: string, now = new Date()): Promise<UsageView> {
  const day = utcDay(now);
  const rows = await db(env.DB).select().from(schema.usageDaily).where(eq(schema.usageDaily.day, day)).all();
  const pick = (metric: string, org: string) => rows.find((r) => r.metric === metric && r.orgId === org);
  const connected = cloudflareConnected(env);
  const metrics = USAGE_METRICS.map((metric) => {
    const def = USAGE_LIMITS[metric];
    const row = def.source === "roster" ? pick(metric, orgId) : pick(metric, ACCOUNT);
    const value = row ? row.value : def.source === "roster" || connected ? 0 : null;
    const share = value === null ? null : value / def.limit;
    return { metric, label: def.label, limit: def.limit, value, share, warn: share !== null && share >= USAGE_WARN_AT, updatedAt: row?.updatedAt ?? null };
  });
  const failed = pick(CF_ERROR, ACCOUNT);
  return {
    day,
    cloudflareConnected: connected,
    lastCloudflareError: failed ? "The last read from Cloudflare failed. Check that the API token has Account Analytics: Read and the account id is right." : null,
    metrics,
  };
}

/**
 * Hourly: refresh Cloudflare numbers, then warn about anything at 80% or more (once per metric per
 * day). Gmail's limit is each company's own; Cloudflare's are the whole site's, so those go to
 * Roster staff (docs/adr/0071), or to every company when no staff member has a login.
 */
export async function runLimitsWatch(env: Bindings, now = new Date()): Promise<void> {
  const orgs = await orgRowsForRun(env, "limits-watch");
  await refreshCloudflareUsage(env, now);
  const toldStaff = new Map<string, boolean>();
  for (const { id: orgId } of orgs) {
    const view = await usageView(env, orgId, now);
    for (const m of view.metrics.filter((x) => x.warn)) {
      const pct = Math.round((m.share ?? 0) * 100);
      const alert = {
        kind: "usage_warning" as const,
        title: `${m.label}: ${pct}% of today's free limit`,
        body: `${m.value?.toLocaleString("en-US")} of ${m.limit.toLocaleString("en-US")} so far today (resets at midnight UTC). Past the limit, ${m.metric === "gmail_sends" ? "Gmail stops sending until tomorrow" : "Roster stops working until the reset"}.`,
        dedupeKey: `usage:${m.metric}:${view.day}`,
      };
      if (m.metric !== "gmail_sends") {
        if (!toldStaff.has(m.metric)) toldStaff.set(m.metric, await alertStaff(env, alert));
        if (toldStaff.get(m.metric)) continue;
      }
      await notify(env, { orgId, to: { roles: ["account_manager", "senior_chief"] }, ...alert, link: "/system#limits" });
    }
  }
}
