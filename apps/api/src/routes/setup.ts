/**
 * First-run setup (multi-company M4, docs/adr/0072). Mounted at /api/setup:
 *   GET /               any manager: the checklist, or null for a company that never had setup
 *   PUT /steps/:step    settings: { state } mark a step done, skipped, or to do again
 *   PUT /finished       settings: { finished } put the checklist away, or bring it back
 */
import { Hono, type Context } from "hono";
import { SetupFinishInput, SetupStepId, SetupStepInput } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { setActivity } from "../activity/middleware";
import { db } from "../db/client";
import type { AppEnv } from "../env";
import { emitLive } from "../live/hub";
import { markStep, setFinished, setupView } from "../setup/service";

const changed = (c: Context<AppEnv>, id: string) => c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "setup", id, op: "update" }));

export const setupRoutes = new Hono<AppEnv>()
  .get("/", requireManager(), async (c) => c.json(await setupView(c.env.DB, c.var.user.orgId)))
  .put("/steps/:step", requireManager("settings"), async (c) => {
    const step = SetupStepId.safeParse(c.req.param("step"));
    if (!step.success) return c.json({ error: "not_found" }, 404);
    const { state } = SetupStepInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    await markStep(db(c.env.DB), orgId, step.data, state);
    setActivity(c, { entityType: "settings", entityId: step.data, summary: state === "skipped" ? "Skipped a setup step" : state === "done" ? "Finished a setup step" : "Reopened a setup step" });
    changed(c, step.data);
    return c.json(await setupView(c.env.DB, orgId));
  })
  .put("/finished", requireManager("settings"), async (c) => {
    const { finished } = SetupFinishInput.parse(await c.req.json());
    const orgId = c.var.user.orgId;
    await setFinished(db(c.env.DB), orgId, finished);
    if (!finished) setActivity(c, { entityType: "settings", entityId: "setup", summary: "Reopened setup" });
    changed(c, "finished");
    return c.json(await setupView(c.env.DB, orgId));
  });
