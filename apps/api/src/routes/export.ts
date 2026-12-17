/**
 * Owned by workstream 2: Humanity cutover and data export. The shared export helper's API;
 * the web side is apps/web/src/lib/export.ts. Mounted at /api/export:
 *   GET  /customer.zip         every table the org owns as CSV (settings permission)
 *   GET  /:dataset             a named dataset as CSV (?from&to or ?month)
 *   POST /:dataset/sheets      the same dataset as a new Google Sheet
 *   POST /sheets               any table a page built (ExportTable body) as a new Google Sheet
 * Chief Scribes get their Divisions only; time off is for senior roles.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { ExportDataset, ExportParams, ExportTable, exportFileName, seesAllDivisions, toCsv } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { providerFilter } from "../auth/scope";
import { db } from "../db/client";
import { actorOf, recordActivity } from "../activity/record";
import { setActivity } from "../activity/middleware";
import { buildDataset } from "../export/datasets";
import { exportToSheets } from "../export/sheets";
import { customerExport } from "../export/customer";
import type { AppEnv } from "../env";

type C = Context<AppEnv>;

async function dataset(c: C) {
  const name = ExportDataset.safeParse(c.req.param("dataset"));
  if (!name.success) return null;
  const params = ExportParams.parse({ from: c.req.query("from"), to: c.req.query("to"), month: c.req.query("month") });
  return buildDataset(
    { d: db(c.env.DB), orgId: c.var.user.orgId, providerScope: (col) => providerFilter(c, col), senior: seesAllDivisions(c.var.user.role) },
    name.data,
    params,
  );
}

export const exportRoutes = new Hono<AppEnv>()
  .get("/customer.zip", requireManager("settings"), async (c) => {
    const { orgId } = c.var.user;
    const bytes = await customerExport(c.env.DB, orgId);
    c.executionCtx.waitUntil(
      recordActivity(c.env, { orgId, actor: actorOf(c.var.user), action: "export.customer", entityType: "settings", summary: "Downloaded the full data export", subject: null }),
    );
    const day = new Date().toISOString().slice(0, 10);
    return new Response(bytes, {
      headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="roster-data-${day}.zip"`, "cache-control": "no-store" },
    });
  })
  .post("/sheets", requireManager(), async (c) => {
    const table = ExportTable.parse(await c.req.json());
    const res = await exportToSheets(c.env, c.var.user.orgId, table);
    setActivity(c, { summary: `Exported ${table.title} to Google Sheets`, entityType: "other", entityId: null, subject: null });
    return c.json(res, 201);
  })
  .get("/:dataset", requireManager(), async (c) => {
    const table = await dataset(c);
    if (!table) return c.json({ error: "not_found" }, 404);
    return new Response(toCsv(table), {
      headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${exportFileName(table.title)}"`, "cache-control": "no-store" },
    });
  })
  .post("/:dataset/sheets", requireManager(), async (c) => {
    const table = await dataset(c);
    if (!table) return c.json({ error: "not_found" }, 404);
    const res = await exportToSheets(c.env, c.var.user.orgId, table);
    setActivity(c, { summary: `Exported ${table.title} to Google Sheets`, entityType: "other", entityId: null, subject: null });
    return c.json(res, 201);
  });
