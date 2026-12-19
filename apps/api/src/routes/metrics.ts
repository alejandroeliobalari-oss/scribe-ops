/**
 * Owned by workstream: Directories, documents and metrics. Metrics dashboard queries.
 * GET /api/metrics?from=YYYY-MM-DD&to=YYYY-MM-DD (admin only). The math lives in metrics/compute.ts.
 * The "Leaving soon" card is served by the assistant workstream at /api/assistant/departures.
 * Workstream 8 adds, each behind its Feature Flag:
 *   GET /reports?from&to       Division comparison, coverage per Provider, call-outs, spend, headcount ("reports")
 *   GET /roi                   hours saved by automation since the start ("reports")
 *   GET /forecast?weeks=8      expected gaps per week ("coverage_forecast")
 *   GET /unfilled-risk?days=21 Open Shifts likely to go unfilled ("coverage_forecast")
 *   GET /provider-cancellations?from&to  clinics Providers cancelled, with notice (Same day / Prior day / Advance)
 *   GET/PUT /report-settings   Monday briefing and monthly report (senior "settings" permission)
 */
import { Hono } from "hono";
import { and, eq, gte, lt } from "drizzle-orm";
import { AutomationKind, MetricsQuery, ReportSettings } from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { providerFilter, providerScope } from "../auth/scope";
import { requireFlag } from "../ops/flags";
import { loadForecast, loadReports, loadRoi, loadUnfilledRisk } from "../metrics/load";
import { getReportSettings, saveReportSettings } from "../metrics/settings";
import { loadProviderCancellations } from "../metrics/cancellations";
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
})
  .get("/reports", requireAdmin(), requireFlag("reports"), async (c) => {
    const today = new Date().toISOString().slice(0, 10);
    const defaultFrom = new Date(Date.now() - 89 * 86_400_000).toISOString().slice(0, 10);
    const range = MetricsQuery.parse({ from: c.req.query("from") ?? defaultFrom, to: c.req.query("to") ?? today });
    if (range.from > range.to || Date.parse(range.to) - Date.parse(range.from) > 732 * 86_400_000) return c.json({ error: "invalid_range" }, 400);
    return c.json(await loadReports(c.env, c.var.user.orgId, range, await providerScope(c)));
  })
  .get("/roi", requireAdmin(), requireFlag("reports"), async (c) => c.json(await loadRoi(c.env, c.var.user.orgId)))
  .get("/forecast", requireAdmin(), requireFlag("coverage_forecast"), async (c) => {
    const weeks = Math.min(12, Math.max(1, Number(c.req.query("weeks") ?? 8) || 8));
    return c.json(await loadForecast(c.env, c.var.user.orgId, weeks, await providerScope(c)));
  })
  .get("/unfilled-risk", requireAdmin(), requireFlag("coverage_forecast"), async (c) => {
    const days = Math.min(60, Math.max(1, Number(c.req.query("days") ?? 21) || 21));
    return c.json(await loadUnfilledRisk(c.env, c.var.user.orgId, days, await providerScope(c)));
  })
  .get("/provider-cancellations", requireAdmin(), async (c) => {
    const today = new Date().toISOString().slice(0, 10);
    const defaultFrom = new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
    const range = MetricsQuery.parse({ from: c.req.query("from") ?? defaultFrom, to: c.req.query("to") ?? today });
    if (range.from > range.to || Date.parse(range.to) - Date.parse(range.from) > 732 * 86_400_000) return c.json({ error: "invalid_range" }, 400);
    return c.json(await loadProviderCancellations(db(c.env.DB), c.var.user.orgId, range, await providerFilter(c, shifts.providerId)));
  })
  .get("/report-settings", requireManager("settings"), async (c) => c.json(await getReportSettings(db(c.env.DB), c.var.user.orgId)))
  .put("/report-settings", requireManager("settings"), async (c) => {
    const input = ReportSettings.parse({ ...(await getReportSettings(db(c.env.DB), c.var.user.orgId)), ...ReportSettings.partial().parse(await c.req.json()) });
    await saveReportSettings(db(c.env.DB), c.var.user.orgId, input);
    return c.json(input);
  });
