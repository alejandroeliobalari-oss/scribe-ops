/**
 * Owned by the "Sheet sync" thread. Google spreadsheets as sources for Sites, Providers and Scribes.
 * Admin only. Connect spreadsheets -> Check (AI reads the tabs, values come from cells) -> apply the
 * chosen changes. Nothing reaches the directories without an apply (docs/adr/0006).
 */
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import {
  SHEET_FIELDS,
  SheetApplyInput,
  SheetConnectInput,
  SheetKind,
  SheetTabsInput,
  parseSpreadsheetLink,
  spreadsheetUrl,
  type FieldProvenance,
  type SheetFieldKey,
  type SheetFlags,
} from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { db, newId, schema } from "../db/client";
import type { AppEnv } from "../env";
import { emitLive } from "../live/hub";
import type { AiRunner } from "../assistant/extract";
import { getSpreadsheet } from "../sheets/google";
import { applyPlan, listSources, runCheck } from "../sheets/service";

const { sheetSources, sheetLinks, sheetProvenance } = schema;


function ai(c: Context<AppEnv>): AiRunner | null {
  return (c.env.AI as unknown as AiRunner | undefined) ?? null;
}

function live(c: Context<AppEnv>, entity: "sheet_source" | "site" | "provider" | "scribe" | "site_training", id: string, op: "create" | "update" | "delete") {
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op }));
}

export const sheetRoutes = new Hono<AppEnv>()
  .get("/sources", requireManager(), async (c) => c.json(await listSources(db(c.env.DB), c.var.user.orgId)))

  /** Connects a spreadsheet by link. Its tabs are read at the next Check. */
  .post("/sources", requireManager("edit_directory"), async (c) => {
    const { link } = SheetConnectInput.parse(await c.req.json());
    const parsed = parseSpreadsheetLink(link);
    if (!parsed) return c.json({ error: "sheet_link_invalid" }, 400);
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const existing = await d
      .select({ id: sheetSources.id })
      .from(sheetSources)
      .where(and(eq(sheetSources.orgId, orgId), eq(sheetSources.spreadsheetId, parsed.spreadsheetId)))
      .get();
    if (existing) return c.json({ error: "sheet_already_connected" }, 409);
    const meta = await getSpreadsheet(c.env, orgId, parsed.spreadsheetId);
    const id = newId("shs");
    await d.insert(sheetSources).values({ id, orgId, spreadsheetId: meta.spreadsheetId, title: meta.title, excludedSheetIds: [] });
    live(c, "sheet_source", id, "create");
    return c.json((await listSources(d, orgId)).find((s) => s.id === id), 201);
  })

  /** Switches tabs off (or back on). */
  .patch("/sources/:id", requireManager("edit_directory"), async (c) => {
    const { excludedSheetIds } = SheetTabsInput.parse(await c.req.json());
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const res = await d
      .update(sheetSources)
      .set({ excludedSheetIds: [...new Set(excludedSheetIds)] })
      .where(and(eq(sheetSources.id, id), eq(sheetSources.orgId, orgId)))
      .returning({ id: sheetSources.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    live(c, "sheet_source", id, "update");
    return c.json((await listSources(d, orgId)).find((s) => s.id === id));
  })

  /** Disconnects a spreadsheet. Records stay; its links, flags and provenance go. */
  .delete("/sources/:id", requireManager("edit_directory"), async (c) => {
    const id = c.req.param("id");
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const res = await d.delete(sheetSources).where(and(eq(sheetSources.id, id), eq(sheetSources.orgId, orgId))).returning({ id: sheetSources.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    live(c, "sheet_source", id, "delete");
    for (const e of ["site", "provider", "scribe"] as const) live(c, e, id, "update");
    return c.body(null, 204);
  })

  /** Sheet Preview over every connected spreadsheet. Changes no directory data. */
  .post("/check", requireManager("edit_directory"), async (c) => {
    const { preview } = await runCheck(c.env, c.var.user.orgId, ai(c));
    live(c, "sheet_source", "check", "update");
    return c.json(preview);
  })

  /**
   * Applies the previewed changes whose keys are given. The Sheets are read again; a change whose
   * values or cells moved since the preview gets a new key and is skipped rather than applied unseen.
   */
  .post("/apply", requireManager("edit_directory"), async (c) => {
    const { keys } = SheetApplyInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const result = await runCheck(c.env, orgId, ai(c));
    const out = await applyPlan(c.env, orgId, result, keys);
    live(c, "sheet_source", "apply", "update");
    for (const e of ["site", "provider", "scribe", "site_training"] as const) live(c, e, "sheets", "update");
    return c.json(out);
  })

  /** Ids flagged "Not in Sheet", for badges in the directories. */
  .get("/flags", requireManager(), async (c) => {
    const rows = await db(c.env.DB)
      .select({ target: sheetLinks.target, entityId: sheetLinks.entityId, inSheet: sheetLinks.inSheet })
      .from(sheetLinks)
      .where(eq(sheetLinks.orgId, c.var.user.orgId));
    // Flag only when no tab has the record any more.
    const present = new Set(rows.filter((r) => r.inSheet).map((r) => `${r.target}:${r.entityId}`));
    const out: SheetFlags = { sites: [], providers: [], scribes: [] };
    for (const r of rows) {
      const k = `${r.target}:${r.entityId}`;
      if (!r.inSheet && !present.has(k) && !out[r.target].includes(r.entityId)) out[r.target].push(r.entityId);
    }
    return c.json(out);
  })

  /** Where each field of one Site, Provider or Scribe came from. */
  .get("/provenance/:target/:id", requireManager(), async (c) => {
    const target = SheetKind.parse(c.req.param("target"));
    const rows = await db(c.env.DB)
      .select()
      .from(sheetProvenance)
      .where(and(eq(sheetProvenance.orgId, c.var.user.orgId), eq(sheetProvenance.target, target), eq(sheetProvenance.entityId, c.req.param("id"))));
    const defs = SHEET_FIELDS[target];
    const out: FieldProvenance[] = rows
      .map((r) => ({
        field: r.field as SheetFieldKey,
        label: r.field === "name" ? "Name" : (defs.find((f) => f.key === r.field)?.label ?? r.field),
        value: r.value,
        appliedAt: r.appliedAt,
        source: {
          sourceId: r.sourceId,
          spreadsheetTitle: r.spreadsheetTitle,
          sheetId: r.sheetId,
          sheetTitle: r.sheetTitle,
          cell: r.cell,
          url: spreadsheetUrl(r.spreadsheetId, r.sheetId, r.cell),
        },
      }))
      .sort((a, b) => defs.findIndex((f) => f.key === a.field) - defs.findIndex((f) => f.key === b.field));
    return c.json(out);
  });


