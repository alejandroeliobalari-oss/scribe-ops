/**
 * Owned by workstream: Shift calendar and weekly patterns. Shifts CRUD, My Shifts.
 * Publishes shift.scribe_changed / shift.opened / shift.filled via events/bus when a Shift's Scribe changes.
 */
import { Hono } from "hono";
import { and, asc, eq, gte } from "drizzle-orm";
import { ShiftInput, ShiftPatch, ShiftQuery, type CalendarLookups } from "@scribe-ops/shared";
import { requireAdmin, requireUser } from "../auth/session";
import { db, newId, nowIso, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { publish } from "../events/bus";
import type { AppEnv } from "../env";
import { assertRefs, badRequest, getShiftView, listShifts, scribeChangeEvents, shiftViewQuery, toUtcIso, updateShift } from "../shifts/service";

const t = schema.shifts;
const DAY_MS = 86_400_000;

export const shiftRoutes = new Hono<AppEnv>()
  /** Admin calendar: Shifts overlapping [from, to), filtered by site/provider/scribe ("open" = no Scribe). */
  .get("/", requireAdmin(), async (c) => {
    const raw = ShiftQuery.parse(c.req.query());
    const q = { ...raw, from: toUtcIso(raw.from), to: toUtcIso(raw.to) };
    if (Date.parse(q.to) - Date.parse(q.from) > 62 * DAY_MS) badRequest("Range too long (max 62 days).");
    return c.json(await listShifts(db(c.env.DB), c.var.user.orgId, q));
  })
  /** Sites, providers and scribes for the calendar filters and edit forms. */
  .get("/lookups", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const [sites, providers, providerSites, scribes, trainings] = await Promise.all([
      d.select({ id: schema.sites.id, name: schema.sites.name, timezone: schema.sites.timezone }).from(schema.sites).where(eq(schema.sites.orgId, orgId)).orderBy(asc(schema.sites.name)),
      d.select({ id: schema.providers.id, name: schema.providers.name }).from(schema.providers).where(eq(schema.providers.orgId, orgId)).orderBy(asc(schema.providers.name)),
      d.select({ providerId: schema.providerSites.providerId, siteId: schema.providerSites.siteId }).from(schema.providerSites)
        .innerJoin(schema.providers, eq(schema.providers.id, schema.providerSites.providerId)).where(eq(schema.providers.orgId, orgId)),
      d.select({ id: schema.scribes.id, name: schema.scribes.name, active: schema.scribes.active }).from(schema.scribes).where(eq(schema.scribes.orgId, orgId)).orderBy(asc(schema.scribes.name)),
      d.select({ scribeId: schema.siteTrainings.scribeId, siteId: schema.siteTrainings.siteId }).from(schema.siteTrainings)
        .innerJoin(schema.scribes, eq(schema.scribes.id, schema.siteTrainings.scribeId)).where(eq(schema.scribes.orgId, orgId)),
    ]);
    const group = (rows: { key: string; siteId: string }[]) => {
      const m = new Map<string, string[]>();
      for (const r of rows) m.set(r.key, [...(m.get(r.key) ?? []), r.siteId]);
      return m;
    };
    const ps = group(providerSites.map((r) => ({ key: r.providerId, siteId: r.siteId })));
    const st = group(trainings.map((r) => ({ key: r.scribeId, siteId: r.siteId })));
    const body: CalendarLookups = {
      sites,
      providers: providers.map((p) => ({ ...p, siteIds: ps.get(p.id) ?? [] })),
      scribes: scribes.map((s) => ({ ...s, siteIds: st.get(s.id) ?? [] })),
    };
    return c.json(body);
  })
  /** My Shifts: the signed-in Scribe's Shifts from `from` (default: start of today, UTC) onward. */
  .get("/mine", requireUser(), async (c) => {
    const scribeId = c.var.user.scribeId;
    if (!scribeId) return c.json([]);
    const from = toUtcIso(c.req.query("from") ?? new Date(Date.now() - DAY_MS).toISOString());
    const rows = await shiftViewQuery(
      db(c.env.DB),
      and(eq(t.orgId, c.var.user.orgId), eq(t.scribeId, scribeId), gte(t.endsAt, from)),
    );
    // Scribes don't see Admin notes.
    return c.json(rows.slice(0, 200).map((r) => ({ ...r, notes: null })));
  })
  .get("/:id", requireAdmin(), async (c) => {
    const row = await getShiftView(db(c.env.DB), c.var.user.orgId, c.req.param("id"));
    return row ? c.json(row) : c.json({ error: "not_found" }, 404);
  })
  /** A one-off Shift, not from a Weekly Pattern. */
  .post("/", requireAdmin(), async (c) => {
    const parsed = ShiftInput.parse(await c.req.json());
    const input = { ...parsed, startsAt: toUtcIso(parsed.startsAt), endsAt: toUtcIso(parsed.endsAt) };
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    await assertRefs(d, orgId, input);
    if (input.endsAt <= input.startsAt) badRequest("A shift must end after it starts.");
    const now = nowIso();
    const row = {
      id: newId("shf"),
      orgId,
      ...input,
      notes: input.notes ?? null,
      status: (input.scribeId ? "assigned" : "open") as "assigned" | "open",
      openedAt: input.scribeId ? null : now,
      filledAt: input.scribeId ? now : null,
    };
    await d.insert(t).values(row);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: row.id, op: "create" }));
    for (const e of scribeChangeEvents(row.id, null, row.scribeId).filter((e) => e.type !== "shift.filled")) {
      publish(c.executionCtx, { env: c.env, orgId }, e);
    }
    return c.json(row, 201);
  })
  /** Edit or clear one Shift. Clearing = { scribeId: null } (the Shift opens); cancel = { state: "cancelled" }. */
  .patch("/:id", requireAdmin(), async (c) => {
    const patch = ShiftPatch.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const res = await updateShift(db(c.env.DB), orgId, c.req.param("id"), patch);
    if (!res) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id: res.row.id, op: "update" }));
    for (const e of res.events) publish(c.executionCtx, { env: c.env, orgId }, e);
    return c.json(res.row);
  })
  /**
   * Deletes a one-off Shift. A generated Shift is cancelled instead, so the
   * generator does not bring it back.
   */
  .delete("/:id", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const id = c.req.param("id");
    const row = await d.select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.patternId) {
      await updateShift(d, orgId, id, { state: "cancelled" });
      c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id, op: "update" }));
    } else {
      await d.delete(t).where(and(eq(t.id, id), eq(t.orgId, orgId)));
      c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "shift", id, op: "delete" }));
    }
    return c.body(null, 204);
  });
