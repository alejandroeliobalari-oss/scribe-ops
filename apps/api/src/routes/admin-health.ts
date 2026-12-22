/**
 * Round two, workstream 8: admin and reliability (docs/adr/0032). Mounted at /api/admin-health.
 * Senior roles only (the settings permission); the team permission for handover and access review.
 *   GET  /data                  data health check (LIV2)
 *   GET  /jobs                  job heartbeat (OPS1)
 *   GET  /usage                 free-plan limits watch (OPS2)
 *   GET  /feature-usage         which pages each role opens, last 30 days (TRU2, docs/adr/0044)
 *   GET  /settings-history      settings history (ADM4)
 *   POST /settings-history/:id/revert
 *   GET  /access-review         this quarter's access review (ADM2)
 *   POST /access-review         { userId, decision: keep | remove }
 *   GET  /handovers             recent manager handovers (ADM1)
 *   POST /handovers/preview     HandoverInput -> what would move
 *   POST /handovers             HandoverInput -> moves it
 */
import { Hono } from "hono";
import { AccessDecisionInput, HandoverInput } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { setActivity } from "../activity/middleware";
import { dateIn } from "../assistant/util";
import { emitLive } from "../live/hub";
import { jobViews } from "../ops/heartbeat";
import { usageView } from "../ops/usage";
import { dataHealth } from "../admin/data-health";
import { revertChange, settingsHistory } from "../admin/settings-history";
import { accessReviewView, decideAccess } from "../admin/access-review";
import { previewHandover, recentHandovers, runHandover } from "../admin/handover";
import type { AppEnv } from "../env";
import { featureUsage } from "../follow-up/usage";
import { todayOf } from "../org-zone";

const REVERT_ERRORS = {
  not_found: [404, "That change isn't there any more."],
  already_reverted: [409, "That change was already put back."],
  changed_since: [409, "Those settings changed again since. Put back the later change first, or edit the setting directly."],
} as const;

export const adminHealthRoutes = new Hono<AppEnv>()
  .get("/data", requireManager("settings"), async (c) => c.json(await dataHealth(c.env, c.var.user.orgId, (await todayOf(c)))))
  .get("/jobs", requireManager("settings"), async (c) => c.json(await jobViews(c.env)))
  .get("/usage", requireManager("settings"), async (c) => c.json(await usageView(c.env, c.var.user.orgId)))
  .get("/feature-usage", requireManager("settings"), async (c) => c.json(await featureUsage(c.env, c.var.user.orgId)))
  .get("/settings-history", requireManager("settings"), async (c) => c.json(await settingsHistory(c.env, c.var.user.orgId)))
  .post("/settings-history/:id/revert", requireManager("settings"), async (c) => {
    const r = await revertChange(c.env, c.var.user, c.req.param("id"));
    if (!r.ok) {
      const [status, message] = REVERT_ERRORS[r.error];
      return c.json({ error: r.error, message }, status);
    }
    setActivity(c, { entityType: "settings", entityId: null, summary: "Put back a settings change", subject: null });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "admin_health", id: "settings_history", op: "update" }));
    return c.json({ ok: true, id: r.id });
  })
  .get("/access-review", requireManager("team"), async (c) => c.json(await accessReviewView(c.env, c.var.user.orgId)))
  .post("/access-review", requireManager("team"), async (c) => {
    const input = AccessDecisionInput.parse(await c.req.json());
    const r = await decideAccess(c.env, c.var.user, input);
    if (!r.ok) return c.json({ error: r.error, message: r.message }, r.status);
    const person = r.view.people.find((p) => p.userId === input.userId);
    setActivity(c, {
      entityType: "settings",
      entityId: null,
      summary: input.decision === "remove" ? `Removed ${person?.name ?? "a manager"} in the access review` : `Kept ${person?.name ?? "a manager"} in the access review`,
      subject: null,
    });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "team", id: input.userId, op: "update" }));
    return c.json(r.view);
  })
  .get("/handovers", requireManager("team"), async (c) => c.json(await recentHandovers(c.env, c.var.user.orgId)))
  .post("/handovers/preview", requireManager("team"), async (c) => {
    const input = HandoverInput.parse(await c.req.json());
    const p = await previewHandover(c.env, c.var.user.orgId, input, (await todayOf(c)));
    return p ? c.json(p) : c.json({ error: "not_found" }, 404);
  })
  .post("/handovers", requireManager("team"), async (c) => {
    const input = HandoverInput.parse(await c.req.json());
    const r = await runHandover(c.env, c.var.user, input, (await todayOf(c)));
    if (!r) return c.json({ error: "not_found" }, 404);
    setActivity(c, { entityType: "settings", entityId: null, summary: "Handed a manager's work to another manager", subject: null });
    for (const entity of ["team", "task", "admin_health"] as const) c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id: r.id, op: "update" }));
    return c.json(r, 201);
  });
