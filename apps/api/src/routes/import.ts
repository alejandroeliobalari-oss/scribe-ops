/**
 * Owned by workstream 2: imports and data export.
 * Mounted at /api/import (senior roles: edit_directory):
 *   POST /preview        dry run: what importing these rows would do (writes nothing)
 *   POST /               import Scribes or Shifts from rows read from a CSV, Excel file or Google Sheet
 *   GET  /google-sheet   a Google Sheet's tabs and one tab's cells (?link=…&tab=…), read as the connected account
 *   GET  /duplicates     Scribes, Providers and Sites that look entered twice
 */
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { TableImportInput, findDuplicates, parseSpreadsheetLink, type DuplicateReport, type GoogleSheetTable } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { applyWrites, planImport, todayIn } from "../import/plan";
import { getSpreadsheet, getTabsValues } from "../sheets/google";
import type { AppEnv } from "../env";
import { zoneOf } from "../org-zone";

const SOURCE_LABEL = { csv: "a CSV file", excel: "an Excel file", google_sheet: "a Google Sheet" } as const;

export const importRoutes = new Hono<AppEnv>()
  .use("*", requireManager("edit_directory"))
  .post("/preview", async (c) => {
    const parsed = TableImportInput.parse({ ...((await c.req.json()) as object), dryRun: true });
    const input = { ...parsed, timezone: parsed.timezone ?? (await zoneOf(c)) };
    const { plan } = await planImport(db(c.env.DB), c.var.user.orgId, input, todayIn(input.timezone));
    return c.json(plan);
  })
  .post("/", async (c) => {
    const parsed = TableImportInput.parse({ ...((await c.req.json()) as object), dryRun: false });
    const input = { ...parsed, timezone: parsed.timezone ?? (await zoneOf(c)) };
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const { plan, writes } = await planImport(d, orgId, input, todayIn(input.timezone));
    const touched = await applyWrites(d, writes);
    for (const entity of touched) c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity, id: "*", op: "create" }));
    const n = input.kind === "employees" ? `${plan.counts.create} new and ${plan.counts.update} updated scribes` : `${plan.counts.create} shifts`;
    setActivity(c, { summary: `Imported ${n} from ${SOURCE_LABEL[input.source]}`, entityType: input.kind === "employees" ? "scribe" : "shift", entityId: null });
    return c.json(plan);
  })
  .get("/google-sheet", async (c) => {
    const link = parseSpreadsheetLink(c.req.query("link") ?? "");
    if (!link) return c.json({ error: "sheet_link_invalid" }, 400);
    const orgId = c.var.user.orgId;
    const meta = await getSpreadsheet(c.env, orgId, link.spreadsheetId);
    if (!meta.tabs.length) return c.json({ error: "sheet_tab_not_found" }, 422);
    const wanted = c.req.query("tab");
    const tab = meta.tabs.find((t) => t.title === wanted) ?? meta.tabs.find((t) => t.sheetId === link.sheetId) ?? meta.tabs[0]!;
    const [rows = []] = await getTabsValues(c.env, orgId, meta.spreadsheetId, [tab.title]);
    const body: GoogleSheetTable = {
      spreadsheetId: meta.spreadsheetId,
      title: meta.title,
      tabs: meta.tabs.map((t) => ({ sheetId: t.sheetId, title: t.title })),
      tab: tab.title,
      rows,
    };
    return c.json(body);
  })
  .get("/duplicates", async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const { scribes, providers, sites } = schema;
    const [s, p, si] = await Promise.all([
      d.select({ id: scribes.id, name: scribes.name, workEmail: scribes.workEmail, personalEmail: scribes.personalEmail, phone: scribes.phone }).from(scribes).where(eq(scribes.orgId, orgId)),
      d.select({ id: providers.id, name: providers.name, email: providers.email, phone: providers.phone }).from(providers).where(eq(providers.orgId, orgId)),
      d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, orgId)),
    ]);
    const report: DuplicateReport = {
      scribes: findDuplicates(s.map((x) => ({ id: x.id, name: x.name, emails: [x.workEmail, x.personalEmail], phone: x.phone }))),
      providers: findDuplicates(p.map((x) => ({ id: x.id, name: x.name, emails: [x.email], phone: x.phone }))),
      sites: findDuplicates(si),
    };
    return c.json(report);
  });
