/**
 * Calendar and scheduling upgrades, mounted at /api/calendar. Owned by workstream 3.
 *
 *   GET    /closures?from&to          holidays, Site closures, Provider out of office (SCH4, SCH5)
 *   POST   /closures/preview          how many Shifts a new Closure covers
 *   POST   /closures                  add one (cancels covered Shifts unless affected = "keep")
 *   DELETE /closures/:id              remove one (restores the Shifts it cancelled)
 *   GET    /publishing                draft schedule state (SCH6)
 *   PUT    /publishing                turn draft schedules on or off
 *   POST   /publish                   publish drafts through a date
 *   POST   /bulk                      bulk edit (SCH2)
 *   POST   /copy                      copy a day or week (SCH3)
 *   POST   /shifts/:id/split          split a Shift (SCH12)
 *   POST   /undo                      undo the last edit (SCH13)
 *   GET    /presets, POST, DELETE /:id   Shift Presets (SCH16)
 *   GET    /views, POST, DELETE /:id     saved calendar filters (ADM8)
 *   GET    /travel, PUT                  travel minutes between Sites (PRO7)
 */
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  allowed, BulkEditInput,
  ClosureInput,
  CopyInput,
  DraftModeInput,
  PublishInput,
  SavedViewInput,
  ShiftPresetInput,
  SplitInput,
  UndoInput,
  cleanViewParams,
  type DomainEvent,
} from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { assertProvider, assertShift, providerScope } from "../auth/scope";
import { setActivity } from "../activity/middleware";
import { db, newId, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import type { AppEnv } from "../env";
import { coveredShifts, createClosure, deleteClosure, getClosure, listClosures } from "../shifts/closures";
import { publishThrough, publishingState, startDrafting } from "../shifts/publishing";
import { sendChangeNotices } from "../shifts/change-notices";
import { bulkEdit, copyShifts, splitShift, undoEdits } from "../shifts/bulk";
import { generateAll } from "../shifts/generate";
import { badRequest } from "../shifts/service";

type C = Context<AppEnv>;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function announce(c: C, events: DomainEvent[], touched: boolean) {
  const orgId = c.var.user.orgId;
  if (touched) c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: "bulk", op: "update" }));
  for (const e of events) {
    // The manager who made the change isn't notified about it.
    publish(c.executionCtx, { env: c.env, orgId }, e.type === "shift.scribe_changed" ? { ...e, actorUserId: c.var.user.userId } : e);
  }
}

/** Holidays and Site closures touch every Division: senior roles only. Provider out of office: the Provider's managers. */
async function assertClosureAccess(c: C, kind: string, providerId: string | null) {
  if (kind === "provider_out") await assertProvider(c, providerId);
  else if (!allowed(c.var.user, "settings")) {
    throw new HTTPException(403, {
      res: Response.json({ error: "forbidden", message: "Only the Senior Account Manager and Senior Chief Scribe can change holidays and site closures." }, { status: 403 }),
    });
  }
}

export const calendarRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())

  // ---- Closures ----------------------------------------------------------
  .get("/closures", async (c) => {
    const q = z.object({ from: isoDate.optional(), to: isoDate.optional() }).parse(c.req.query());
    const range = q.from && q.to ? { from: q.from, to: q.to } : undefined;
    return c.json(await listClosures(db(c.env.DB), c.var.user.orgId, range));
  })
  .post("/closures/preview", async (c) => {
    const input = ClosureInput.parse(await c.req.json());
    await assertClosureAccess(c, input.kind, input.providerId);
    const rows = await coveredShifts(db(c.env.DB), c.var.user.orgId, input, await providerScope(c));
    return c.json({ shifts: rows.length, assigned: rows.filter((r) => r.scribeId).length });
  })
  .post("/closures", async (c) => {
    const input = ClosureInput.parse(await c.req.json());
    await assertClosureAccess(c, input.kind, input.providerId);
    if (input.siteId) {
      const ok = await db(c.env.DB).select({ id: schema.sites.id }).from(schema.sites).where(and(eq(schema.sites.id, input.siteId), eq(schema.sites.orgId, c.var.user.orgId))).get();
      if (!ok) badRequest("Unknown site");
    }
    const orgId = c.var.user.orgId;
    const res = await createClosure(c.env, orgId, input, await providerScope(c), c.var.user.userId);
    setActivity(c, { entityId: res.closure.id, subject: res.closure.name });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "closure", id: res.closure.id, op: "create" }));
    if (res.cancelled) c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: res.closure.id, op: "update" }));
    return c.json(res, 201);
  })
  .delete("/closures/:id", async (c) => {
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const closure = await getClosure(d, orgId, c.req.param("id"));
    if (!closure) return c.json({ error: "not_found" }, 404);
    await assertClosureAccess(c, closure.kind, closure.providerId);
    setActivity(c, { subject: closure.name });
    const res = await deleteClosure(c.env, orgId, closure.id, c.var.user.userId);
    // Days the Closure blocked can have generated Shifts again.
    const gen = await generateAll(d, orgId);
    announce(c, [...res.events, ...gen.events], true);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "closure", id: closure.id, op: "delete" }));
    return c.json({ restored: res.restored, created: gen.created });
  })

  // ---- Draft schedules ---------------------------------------------------
  .get("/publishing", async (c) => c.json(await publishingState(db(c.env.DB), c.var.user.orgId)))
  .put("/publishing", requireManager("settings"), async (c) => {
    const input = DraftModeInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    if (input.enabled) {
      if (!input.publishedThrough) badRequest("Pick the last day scribes can already see.");
      await startDrafting(d, orgId, input.publishedThrough!);
    } else {
      const { result, event } = await publishThrough(d, orgId, null, { keepDrafting: false });
      if (event.shiftIds.length) {
        publish(c.executionCtx, { env: c.env, orgId }, { type: "schedule.published", through: "all", ...event, actorUserId: c.var.user.userId });
        c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: "publish", op: "update" }));
      }
      setActivity(c, { subject: `Published ${result.published} draft shifts` });
    }
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "schedule_settings", id: orgId, op: "update" }));
    return c.json(await publishingState(d, orgId));
  })
  .post("/publish", requireManager("settings"), async (c) => {
    const { through } = PublishInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const { result, event } = await publishThrough(db(c.env.DB), orgId, through, { keepDrafting: true });
    setActivity(c, { subject: `${result.published} shifts through ${through}` });
    if (event.shiftIds.length) {
      publish(c.executionCtx, { env: c.env, orgId }, { type: "schedule.published", through, ...event, actorUserId: c.var.user.userId });
      c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: "publish", op: "update" }));
    } else {
      // No new drafts: publishing again only tells Scribes what changed since the last publish (SCH2).
      result.scribesNotified = await sendChangeNotices(c.env, orgId, { through, newShiftIds: [], actorUserId: c.var.user.userId });
    }
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "schedule_settings", id: orgId, op: "update" }));
    return c.json(result);
  })

  // ---- Bulk edit, copy, split, undo ------------------------------------------
  .post("/bulk", async (c) => {
    const input = BulkEditInput.parse(await c.req.json());
    const res = await bulkEdit(db(c.env.DB), c.var.user.orgId, input, await providerScope(c));
    setActivity(c, { subject: `${res.changed} shifts: ${input.action.type.replace("_", " ")}` });
    announce(c, res.events, res.changed > 0);
    return c.json({ changed: res.changed, skipped: res.skipped, undo: res.undo });
  })
  .post("/copy", async (c) => {
    const input = CopyInput.parse(await c.req.json());
    const res = await copyShifts(db(c.env.DB), c.var.user.orgId, input, await providerScope(c));
    setActivity(c, { subject: `${res.created} shifts copied from ${input.from}${input.to !== input.from ? ` to ${input.to}` : ""}` });
    announce(c, res.events, res.created > 0);
    return c.json({ created: res.created, skipped: res.skipped, createdIds: res.createdIds, undo: { restore: [], removeIds: res.createdIds } });
  })
  .post("/shifts/:id/split", async (c) => {
    const id = c.req.param("id");
    await assertShift(c, id);
    const input = SplitInput.parse(await c.req.json());
    const res = await splitShift(db(c.env.DB), c.var.user.orgId, id, input.at, input.secondScribeId);
    if (!res) return c.json({ error: "not_found" }, 404);
    setActivity(c, { entityId: id });
    announce(c, res.events, true);
    return c.json({ secondId: res.secondId, undo: res.undo });
  })
  .post("/undo", async (c) => {
    const input = UndoInput.parse(await c.req.json());
    const res = await undoEdits(db(c.env.DB), c.var.user.orgId, input, await providerScope(c));
    setActivity(c, { subject: `${res.restored + res.removed} shifts put back` });
    announce(c, res.events, res.restored + res.removed > 0);
    return c.json({ restored: res.restored, removed: res.removed });
  })

  // ---- Shift Presets -------------------------------------------------------
  .get("/presets", async (c) => {
    const p = schema.shiftPresets;
    return c.json(
      await db(c.env.DB)
        .select({ id: p.id, name: p.name, startTime: p.startTime, endTime: p.endTime, siteId: p.siteId, providerId: p.providerId })
        .from(p)
        .where(eq(p.orgId, c.var.user.orgId))
        .orderBy(asc(p.startTime), asc(p.name)),
    );
  })
  .post("/presets", async (c) => {
    const input = ShiftPresetInput.parse(await c.req.json());
    if (input.startTime === input.endTime) badRequest("Start and end time can't be the same.");
    const row = { id: newId("pst"), orgId: c.var.user.orgId, ...input };
    await db(c.env.DB).insert(schema.shiftPresets).values(row);
    setActivity(c, { subject: input.name });
    c.executionCtx.waitUntil(emitLive(c.env, row.orgId, { entity: "shift_preset", id: row.id, op: "create" }));
    return c.json(row, 201);
  })
  .delete("/presets/:id", async (c) => {
    const p = schema.shiftPresets;
    const orgId = c.var.user.orgId;
    await db(c.env.DB).delete(p).where(and(eq(p.orgId, orgId), eq(p.id, c.req.param("id"))));
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift_preset", id: c.req.param("id"), op: "delete" }));
    return c.body(null, 204);
  })

  // ---- Saved filters (per manager) -------------------------------------------
  .get("/views", async (c) => {
    const v = schema.savedViews;
    return c.json(
      await db(c.env.DB)
        .select({ id: v.id, name: v.name, params: v.params })
        .from(v)
        .where(and(eq(v.orgId, c.var.user.orgId), eq(v.userId, c.var.user.userId)))
        .orderBy(asc(v.createdAt)),
    );
  })
  .post("/views", async (c) => {
    const input = SavedViewInput.parse(await c.req.json());
    const params = cleanViewParams(input.params);
    if (!params) badRequest("Pick a site, provider or scribe filter first.");
    const row = { id: newId("view"), orgId: c.var.user.orgId, userId: c.var.user.userId, name: input.name, params };
    await db(c.env.DB).insert(schema.savedViews).values(row);
    c.executionCtx.waitUntil(emitLive(c.env, row.orgId, { entity: "saved_view", id: row.id, op: "create" }));
    return c.json({ id: row.id, name: row.name, params }, 201);
  })
  .delete("/views/:id", async (c) => {
    const v = schema.savedViews;
    const { orgId, userId } = c.var.user;
    await db(c.env.DB).delete(v).where(and(eq(v.orgId, orgId), eq(v.userId, userId), eq(v.id, c.req.param("id"))));
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "saved_view", id: c.req.param("id"), op: "delete" }));
    return c.body(null, 204);
  })

  // ---- Travel time ---------------------------------------------------------
  .get("/travel", async (c) => {
    const row = await db(c.env.DB)
      .select({ m: schema.scheduleSettings.travelMinutes })
      .from(schema.scheduleSettings)
      .where(eq(schema.scheduleSettings.orgId, c.var.user.orgId))
      .get();
    return c.json({ travelMinutes: row?.m ?? null });
  })
  .put("/travel", requireManager("settings"), async (c) => {
    const { travelMinutes } = z.object({ travelMinutes: z.number().int().min(5).max(240).nullable() }).parse(await c.req.json());
    const orgId = c.var.user.orgId;
    await db(c.env.DB)
      .insert(schema.scheduleSettings)
      .values({ orgId, travelMinutes })
      .onConflictDoUpdate({ target: schema.scheduleSettings.orgId, set: { travelMinutes } });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "schedule_settings", id: orgId, op: "update" }));
    return c.json({ travelMinutes });
  });
