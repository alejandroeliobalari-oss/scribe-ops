/**
 * Settings for numbers that used to be fixed in code (docs/adr/0052).
 *   GET /api/tunables   every value (defaults filled in), for any signed-in manager
 *   PUT /api/tunables   { key: value } for the values to change (settings permission)
 */
import { Hono } from "hono";
import { TunablesInput } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { db } from "../db/client";
import type { AppEnv } from "../env";
import { emitLive } from "../live/hub";
import { getTunables, saveTunables, TunablesError } from "../tunables/service";

export const tunablesRoutes = new Hono<AppEnv>()
  .get("/", requireManager(), async (c) => c.json(await getTunables(db(c.env.DB), c.var.user.orgId)))
  .put("/", requireManager("settings"), async (c) => {
    const parsed = TunablesInput.safeParse(await c.req.json());
    if (!parsed.success) return c.json({ error: "invalid_input", message: "One of those settings doesn't exist." }, 400);
    try {
      const saved = await saveTunables(db(c.env.DB), c.var.user.orgId, parsed.data);
      c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "schedule_settings", id: "tunables", op: "update" }));
      return c.json(saved);
    } catch (e) {
      if (e instanceof TunablesError) return c.json({ error: "invalid_input", message: e.message }, 400);
      throw e;
    }
  });
