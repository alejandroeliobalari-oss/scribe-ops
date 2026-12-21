/**
 * Round two, workstream 6: providers, clients and reports (docs/adr/0030). Mounted at /api/client-reports.
 * Every manager reads (Chief Scribes see their Divisions' Shifts only); setup changes need edit_directory.
 *
 *   GET    /clients                          Clients with their Sites
 *   POST   /clients, PATCH /clients/:id      { name, siteIds } (edit_directory)
 *   DELETE /clients/:id                      (edit_directory)
 *   GET    /clients/:id/review?quarter=YYYY-Qn   quarterly business review pack (PRO3)
 *   GET    /commitments                      this month's coverage commitments (PRO4)
 *   PUT    /commitments                      { kind, targetId, targetPct } (edit_directory)
 *   DELETE /commitments/:id                  (edit_directory)
 *   GET    /site-checklists                  new site checklist (PRO6)
 *   PUT    /site-checklists/:siteId          { key, done } (edit_directory)
 *   GET    /intros/:providerId               intros sent and due for a Provider (PRO8)
 *   POST   /intros/:providerId/:scribeId     send one now
 *   POST   /reports/run                      run a ReportSpec (MET3, MET7)
 *   GET    /reports/saved, POST /reports/saved, PUT/DELETE /reports/saved/:id
 *   POST   /reports/saved/:id/run            run a saved report
 *   POST   /reports/saved/:id/live-sheet     keep it in a Google Sheet refreshed nightly (MET2, settings)
 *   POST   /reports/saved/:id/live-sheet/refresh, DELETE /reports/saved/:id/live-sheet
 *   GET    /team/utilisation?from&to         scheduled vs preferred hours (MET4)
 *   GET    /team/workload?from&to            work handled per manager (MET5, senior roles)
 *   GET    /team/lead-time?from&to           publish lead time per Division (MET6)
 */
import { Hono, type Context } from "hono";
import { and, desc, eq } from "drizzle-orm";
import {
  ClientInput,
  CommitmentInput,
  MetricsQuery,
  ReportSpec,
  SavedReportInput,
  SiteChecklistInput,
  quarterKey,
  quarterOf,
  seesAllDivisions,
  type SavedReportView,
} from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { assertProvider, providerScope } from "../auth/scope";
import { db, newId, nowIso, schema } from "../db/client";
import { orgHasClientLevel } from "../structure/service";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { dateIn } from "../assistant/util";
import type { AppEnv } from "../env";
import { clientScopeOf } from "../clients/wall";
import { commitmentStatuses, loadLeadTime, loadReview, loadUtilisation, loadWorkload, runReport } from "../client-reports/load";
import {
  deleteClient,
  introCandidates,
  listClients,
  providerIntros,
  refreshLiveSheet,
  saveClient,
  sendIntro,
  siteChecklists,
  startLiveSheet,
  tickSiteChecklist,
} from "../client-reports/service";
import { todayOf } from "../org-zone";

type C = Context<AppEnv>;
const { savedReports, liveSheetReports, coverageCommitments } = schema;
const live = (c: C, entity: "site" | "provider" | "shift", id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op: "update" }));
const notFound = (c: C) => c.json({ error: "not_found" }, 404);

async function rangeOf(c: C, backDays = 27) {
  const today = (await todayOf(c));
  const from = c.req.query("from") ?? new Date(Date.parse(`${today}T00:00:00Z`) - backDays * 86_400_000).toISOString().slice(0, 10);
  const r = MetricsQuery.parse({ from, to: c.req.query("to") ?? today });
  if (r.from > r.to || Date.parse(r.to) - Date.parse(r.from) > 732 * 86_400_000) return null;
  return r;
}

async function savedView(c: C, id?: string): Promise<SavedReportView[]> {
  const d = db(c.env.DB);
  const rows = await d
    .select({ r: savedReports, live: liveSheetReports })
    .from(savedReports)
    .leftJoin(liveSheetReports, eq(liveSheetReports.savedReportId, savedReports.id))
    .where(and(eq(savedReports.orgId, c.var.user.orgId), id ? eq(savedReports.id, id) : undefined))
    .orderBy(desc(savedReports.updatedAt));
  return rows.flatMap(({ r, live: l }) => {
    const spec = ReportSpec.safeParse(r.spec);
    if (!spec.success) return [];
    return [{ id: r.id, name: r.name, spec: spec.data, createdBy: r.createdByName, createdById: r.createdBy, updatedAt: r.updatedAt, liveSheet: l ? { id: l.id, url: l.url, lastRefreshedAt: l.lastRefreshedAt, lastError: l.lastError } : null }];
  });
}

/** The creator or a senior role may change a saved report. */
async function ownReport(c: C, id: string) {
  const r = await db(c.env.DB).select().from(savedReports).where(and(eq(savedReports.id, id), eq(savedReports.orgId, c.var.user.orgId))).get();
  if (!r) return null;
  if (r.createdBy !== c.var.user.userId && !seesAllDivisions(c.var.user.role)) return "forbidden" as const;
  return r;
}

async function inMyClients(c: Context<AppEnv>, clientId: string): Promise<boolean> {
  const scope = await clientScopeOf(db(c.env.DB), c.var.user);
  return scope === "all" || scope.includes(clientId);
}

export const clientReportRoutes = new Hono<AppEnv>()
  .use("*", requireManager())
  // ---- Clients and the business review pack (PRO3)
  .get("/clients", async (c) => {
    const d = db(c.env.DB);
    const [rows, scope] = await Promise.all([listClients(d, c.var.user.orgId), clientScopeOf(d, c.var.user)]);
    return c.json(scope === "all" ? rows : rows.filter((r) => scope.includes(r.id)));
  })
  .post("/clients", requireManager("edit_directory"), async (c) => {
    // A Senior Chief Scribe limited to some Clients works inside them; adding Clients is for unlimited senior roles (docs/adr/0035).
    if ((await clientScopeOf(db(c.env.DB), c.var.user)) !== "all") return c.json({ error: "forbidden", message: "Ask the Senior Account Manager to add clients." }, 403);
    if (!(await orgHasClientLevel(db(c.env.DB), c.var.user.orgId))) {
      return c.json({ error: "no_clients", message: "Your company doesn't use clients. Turn them on in Settings, Structure first." }, 409);
    }
    const input = ClientInput.parse(await c.req.json());
    const id = await saveClient(db(c.env.DB), c.var.user.orgId, input);
    if (!id) return c.json({ error: "unknown_site", message: "One of those sites no longer exists." }, 400);
    setActivity(c, { entityId: id, subject: input.name });
    live(c, "site", id);
    return c.json({ id }, 201);
  })
  .patch("/clients/:id", requireManager("edit_directory"), async (c) => {
    if (!(await inMyClients(c, c.req.param("id")))) return notFound(c);
    const input = ClientInput.parse(await c.req.json());
    const id = await saveClient(db(c.env.DB), c.var.user.orgId, input, c.req.param("id"));
    if (!id) return notFound(c);
    setActivity(c, { entityId: id, subject: input.name });
    live(c, "site", id);
    return c.json({ id });
  })
  .delete("/clients/:id", requireManager("edit_directory"), async (c) => {
    if ((await clientScopeOf(db(c.env.DB), c.var.user)) !== "all") return notFound(c);
    if (!(await deleteClient(db(c.env.DB), c.var.user.orgId, c.req.param("id")))) return notFound(c);
    live(c, "site", c.req.param("id"));
    return c.body(null, 204);
  })
  .get("/clients/:id/review", async (c) => {
    const q = quarterKey.safeParse(c.req.query("quarter") ?? quarterOf((await todayOf(c))));
    if (!q.success) return c.json({ error: "invalid_quarter" }, 400);
    const review = await loadReview(db(c.env.DB), c.var.user.orgId, await providerScope(c), c.req.param("id"), q.data);
    return review ? c.json(review) : notFound(c);
  })
  // ---- Coverage commitments (PRO4)
  .get("/commitments", async (c) => c.json(await commitmentStatuses(db(c.env.DB), c.var.user.orgId, await providerScope(c))))
  .put("/commitments", requireManager("edit_directory"), async (c) => {
    const input = CommitmentInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const { orgId } = c.var.user;
    const table = input.kind === "provider" ? schema.providers : input.kind === "site" ? schema.sites : schema.clients;
    const target = await d.select({ id: table.id, name: table.name }).from(table).where(and(eq(table.id, input.targetId), eq(table.orgId, orgId))).get();
    if (!target) return notFound(c);
    await d
      .insert(coverageCommitments)
      .values({ id: newId("cmt"), orgId, kind: input.kind, targetId: input.targetId, targetPct: input.targetPct, createdBy: c.var.user.userId })
      .onConflictDoUpdate({ target: [coverageCommitments.orgId, coverageCommitments.kind, coverageCommitments.targetId], set: { targetPct: input.targetPct, updatedAt: nowIso() } });
    setActivity(c, { subject: `${target.name}: ${input.targetPct}%` });
    live(c, "shift", "commitments");
    return c.json({ ok: true });
  })
  .delete("/commitments/:id", requireManager("edit_directory"), async (c) => {
    const res = await db(c.env.DB)
      .delete(coverageCommitments)
      .where(and(eq(coverageCommitments.id, c.req.param("id")), eq(coverageCommitments.orgId, c.var.user.orgId)))
      .returning({ id: coverageCommitments.id });
    if (!res.length) return notFound(c);
    live(c, "shift", "commitments");
    return c.body(null, 204);
  })
  // ---- New site checklist (PRO6)
  .get("/site-checklists", async (c) => c.json(await siteChecklists(db(c.env.DB), c.var.user.orgId)))
  .put("/site-checklists/:siteId", requireManager("edit_directory"), async (c) => {
    const { key, done } = SiteChecklistInput.parse(await c.req.json());
    if (!(await tickSiteChecklist(db(c.env.DB), c.var.user.orgId, c.req.param("siteId"), key, done))) return notFound(c);
    setActivity(c, { entityId: c.req.param("siteId") });
    live(c, "site", c.req.param("siteId"));
    return c.json({ ok: true });
  })
  // ---- Scribe intros (PRO8)
  .get("/intros/:providerId", async (c) => {
    await assertProvider(c, c.req.param("providerId"));
    return c.json(await providerIntros(db(c.env.DB), c.var.user.orgId, c.req.param("providerId")));
  })
  .post("/intros/:providerId/:scribeId", async (c) => {
    await assertProvider(c, c.req.param("providerId"));
    const cand = (await introCandidates(db(c.env.DB), c.var.user.orgId, { providerId: c.req.param("providerId") })).find((x) => x.scribeId === c.req.param("scribeId"));
    if (!cand) return notFound(c);
    const status = await sendIntro(c.env, c.var.user.orgId, cand, c.var.user.userId);
    if (status === "no_email") return c.json({ error: "no_email", message: "Add the provider's email first." }, 400);
    setActivity(c, { entityId: cand.providerId, subject: `${cand.scribeName} to ${cand.providerName}` });
    live(c, "provider", cand.providerId);
    return c.json({ status });
  })
  // ---- Report builder (MET3), year over year (MET7) and live Google Sheets (MET2)
  .post("/reports/run", async (c) => {
    const spec = ReportSpec.parse(await c.req.json());
    return c.json(await runReport(db(c.env.DB), c.var.user.orgId, await providerScope(c), spec, "Report"));
  })
  .get("/reports/saved", async (c) => c.json(await savedView(c)))
  .post("/reports/saved", async (c) => {
    const input = SavedReportInput.parse(await c.req.json());
    const id = newId("srp");
    await db(c.env.DB).insert(savedReports).values({ id, orgId: c.var.user.orgId, name: input.name, spec: input.spec, createdBy: c.var.user.userId, createdByName: c.var.user.name });
    setActivity(c, { entityId: id, subject: input.name });
    return c.json((await savedView(c, id))[0], 201);
  })
  .put("/reports/saved/:id", async (c) => {
    const r = await ownReport(c, c.req.param("id"));
    if (!r) return notFound(c);
    if (r === "forbidden") return c.json({ error: "forbidden", message: "Only the manager who saved this report, or a senior role, can change it." }, 403);
    const input = SavedReportInput.parse(await c.req.json());
    await db(c.env.DB).update(savedReports).set({ name: input.name, spec: input.spec, updatedAt: nowIso() }).where(eq(savedReports.id, r.id));
    setActivity(c, { entityId: r.id, subject: input.name });
    return c.json((await savedView(c, r.id))[0]);
  })
  .delete("/reports/saved/:id", async (c) => {
    const r = await ownReport(c, c.req.param("id"));
    if (!r) return notFound(c);
    if (r === "forbidden") return c.json({ error: "forbidden", message: "Only the manager who saved this report, or a senior role, can delete it." }, 403);
    await db(c.env.DB).delete(savedReports).where(eq(savedReports.id, r.id));
    setActivity(c, { entityId: r.id, subject: r.name });
    return c.body(null, 204);
  })
  .post("/reports/saved/:id/run", async (c) => {
    const [r] = await savedView(c, c.req.param("id"));
    if (!r) return notFound(c);
    return c.json(await runReport(db(c.env.DB), c.var.user.orgId, await providerScope(c), r.spec, r.name));
  })
  .post("/reports/saved/:id/live-sheet", requireManager("settings"), async (c) => {
    const row = await startLiveSheet(c.env, c.var.user.orgId, c.req.param("id"), await providerScope(c), c.var.user.userId);
    if (!row) return notFound(c);
    setActivity(c, { entityId: c.req.param("id") });
    return c.json({ id: row.id, url: row.url }, 201);
  })
  .post("/reports/saved/:id/live-sheet/refresh", requireManager("settings"), async (c) => {
    const l = await db(c.env.DB)
      .select({ id: liveSheetReports.id })
      .from(liveSheetReports)
      .where(and(eq(liveSheetReports.savedReportId, c.req.param("id")), eq(liveSheetReports.orgId, c.var.user.orgId)))
      .get();
    if (!l) return notFound(c);
    const res = await refreshLiveSheet(c.env, c.var.user.orgId, l.id);
    return res.ok ? c.json({ ok: true }) : c.json({ error: "refresh_failed", message: res.error }, 502);
  })
  .delete("/reports/saved/:id/live-sheet", requireManager("settings"), async (c) => {
    const res = await db(c.env.DB)
      .delete(liveSheetReports)
      .where(and(eq(liveSheetReports.savedReportId, c.req.param("id")), eq(liveSheetReports.orgId, c.var.user.orgId)))
      .returning({ id: liveSheetReports.id });
    return res.length ? c.body(null, 204) : notFound(c);
  })
  // ---- Team metrics (MET4-6)
  .get("/team/utilisation", async (c) => {
    const r = await rangeOf(c);
    return r ? c.json(await loadUtilisation(db(c.env.DB), c.var.user.orgId, r)) : c.json({ error: "invalid_range" }, 400);
  })
  .get("/team/workload", async (c) => {
    // Comparing managers is for the senior roles who balance the Divisions.
    if (!seesAllDivisions(c.var.user.role)) return notFound(c);
    const r = await rangeOf(c);
    return r ? c.json(await loadWorkload(db(c.env.DB), c.var.user.orgId, r)) : c.json({ error: "invalid_range" }, 400);
  })
  .get("/team/lead-time", async (c) => {
    const r = await rangeOf(c, 89);
    return r ? c.json(await loadLeadTime(db(c.env.DB), c.var.user.orgId, await providerScope(c), r)) : c.json({ error: "invalid_range" }, 400);
  });
