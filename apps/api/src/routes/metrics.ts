/**
 * Owned by workstream: Directories, documents and metrics. Metrics dashboard queries.
 * GET /api/metrics?from=YYYY-MM-DD&to=YYYY-MM-DD (admin only). The math lives in metrics/compute.ts.
 * The "Leaving soon" card is served by the assistant workstream at /api/assistant/departures.
 */
import { Hono } from "hono";
import { and, eq, gte, lt } from "drizzle-orm";
import { AutomationKind, MetricsQuery } from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import { providerFilter } from "../auth/scope";
import { db, schema } from "../db/client";
import { computeMetrics } from "../metrics/compute";
import type { AppEnv } from "../env";

const { shifts, scribes, sites, providers, automationLog } = schema;

const dayAfter = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

export const metricsRoutes = new Hono<AppEnv>().get("/", requireAdmin(), async (c) => {
  const today = new Date().toISOString().slice(0, 10);
  const defaultFrom = new Date(Date.now() - 27 * 86_400_000).toISOString().slice(0, 10);
  const range = MetricsQuery.parse({ from: c.req.query("from") ?? defaultFrom, to: c.req.query("to") ?? today });
  if (range.from > range.to) return c.json({ error: "invalid_range" }, 400);

  const orgId = c.var.user.orgId;
  const d = db(c.env.DB);
  // Pad the window by a day each side; compute.ts filters by the shift's date exactly.
  const lo = new Date(Date.parse(`${range.from}T00:00:00Z`) - 86_400_000).toISOString();
  const hi = `${dayAfter(dayAfter(range.to))}T00:00:00.000Z`;
  const [shiftRows, scribeRows, siteRows, providerRows, logRows] = await Promise.all([
    d
      .select({
        id: shifts.id,
        startsAt: shifts.startsAt,
        endsAt: shifts.endsAt,
        status: shifts.status,
        scribeId: shifts.scribeId,
        siteId: shifts.siteId,
        providerId: shifts.providerId,
        openedAt: shifts.openedAt,
        filledAt: shifts.filledAt,
      })
      .from(shifts)
      // Chief Scribes see metrics for their Divisions' Providers only.
      .where(and(eq(shifts.orgId, orgId), gte(shifts.startsAt, lo), lt(shifts.startsAt, hi), await providerFilter(c, shifts.providerId))),
    d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(eq(scribes.orgId, orgId)),
    d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, orgId)),
    d.select({ id: providers.id, name: providers.name }).from(providers).where(eq(providers.orgId, orgId)),
    d
      .select({ kind: automationLog.kind })
      .from(automationLog)
      .where(
        and(
          eq(automationLog.orgId, orgId),
          gte(automationLog.createdAt, `${range.from}T00:00:00.000Z`),
          lt(automationLog.createdAt, `${dayAfter(range.to)}T00:00:00.000Z`),
        ),
      ),
  ]);
  const toMap = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.id, r.name]));
  const kinds = logRows.map((r) => AutomationKind.safeParse(r.kind)).flatMap((p) => (p.success ? [p.data] : []));
  return c.json(
    computeMetrics(range, shiftRows, kinds, { scribes: toMap(scribeRows), sites: toMap(siteRows), providers: toMap(providerRows) }),
  );
});
