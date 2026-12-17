/**
 * Settings > Schedule (overtime limits). Mounted at /api/schedule:
 *   GET    /settings
 *   PUT    /settings        { weeklyHoursLimit, dailyHoursLimit }
 */
import { Hono } from "hono";
import { ScheduleSettings } from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { getScheduleSettings } from "../shifts/warnings";
import type { AppEnv } from "../env";

export const scheduleRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())
  .get("/settings", async (c) => c.json(await getScheduleSettings(db(c.env.DB), c.var.user.orgId)))
  // Overtime limits are org-wide: senior roles only (docs/adr/0011).
  .put("/settings", requireManager("settings"), async (c) => {
    const input = ScheduleSettings.parse(await c.req.json());
    const { orgId } = c.var.user;
    const values = { weeklyHoursLimit: Math.round(input.weeklyHoursLimit), dailyHoursLimit: input.dailyHoursLimit == null ? null : Math.round(input.dailyHoursLimit) };
    await db(c.env.DB)
      .insert(schema.scheduleSettings)
      .values({ orgId, ...values })
      .onConflictDoUpdate({ target: schema.scheduleSettings.orgId, set: values });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "schedule_settings", id: orgId, op: "update" }));
    return c.json(values);
  });
