/**
 * Notifications and follow-up, ideas round three WS3 (docs/adr/0044). Mounted at /api/follow-up.
 *   POST   /seen/:page            { since? } -> ChangesView; records this visit (EVE3, managers)
 *   GET    /snoozes               my running snoozes (EVE9, managers)
 *   PUT    /snoozes               SnoozeInput -> SnoozeView
 *   DELETE /snoozes/:type/:id     wake it now
 *   POST   /usage/view            { area, page }: one page view a day (TRU2, everyone signed in)
 *   GET    /usage/mine            RoleUsageView: admin pages my role opened in 30 days (EVE1, managers)
 * The feature usage report itself is GET /api/admin-health/feature-usage.
 */
import { Hono } from "hono";
import { PageViewInput, SeenInput, SeenPage, SnoozeInput, SnoozeItemType } from "@scribe-ops/shared";
import { requireManager, requireSignedIn } from "../auth/session";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";
import { changesSince } from "../follow-up/seen";
import { mySnoozes, snooze, unsnooze } from "../follow-up/snoozes";
import { recordView, roleUsage } from "../follow-up/usage";

const SNOOZE_ERRORS = {
  not_found: [404, "That isn't there any more."],
  too_far: [400, "Pick a time within the next month."],
  past: [400, "Pick a time later than now."],
} as const;

export const followUpRoutes = new Hono<AppEnv>()
  .post("/seen/:page", requireManager(), async (c) => {
    const page = SeenPage.parse(c.req.param("page"));
    const body = SeenInput.parse(await c.req.json().catch(() => ({})));
    return c.json(await changesSince(c, page, body.since));
  })
  .get("/snoozes", requireManager(), async (c) => c.json(await mySnoozes(c.env, c.var.user)))
  .put("/snoozes", requireManager(), async (c) => {
    const input = SnoozeInput.parse(await c.req.json());
    const r = await snooze(c.env, c.var.user, input);
    if (!r.ok) {
      const [status, message] = SNOOZE_ERRORS[r.error];
      return c.json({ error: r.error, message }, status);
    }
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "snooze", id: c.var.user.userId, op: "update" }));
    return c.json(r.view);
  })
  .delete("/snoozes/:type/:id", requireManager(), async (c) => {
    const type = SnoozeItemType.parse(c.req.param("type"));
    await unsnooze(c.env, c.var.user, type, c.req.param("id"));
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "snooze", id: c.var.user.userId, op: "delete" }));
    return c.body(null, 204);
  })
  .post("/usage/view", requireSignedIn(), async (c) => {
    const input = PageViewInput.parse(await c.req.json());
    await recordView(c.env, c.var.user, input);
    return c.body(null, 204);
  })
  .get("/usage/mine", requireManager(), async (c) => c.json(await roleUsage(c.env, c.var.user.orgId, c.var.user.role)));
