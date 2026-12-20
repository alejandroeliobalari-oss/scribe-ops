/**
 * Shift rules (readiness WS5, docs/adr/0064). Mounted at /api/shift-rules:
 *   GET    /           published rules (or Roster's defaults), the draft, history and editor choices
 *   PUT    /draft      { rules } save the draft                                          settings
 *   DELETE /draft      throw the draft away                                              settings
 *   GET    /preview    who publishing the draft affects over the next two weeks
 *   POST   /publish    the draft becomes the rules everyone is checked against           settings
 * Every manager who schedules reads; changing rules needs the settings permission.
 */
import { Hono } from "hono";
import { SaveShiftRulesInput } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { db } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";
import { discardRulesDraft, getRulesView, previewRules, publishRulesDraft, saveRulesDraft } from "../shift-rules/service";

const ID = "shift_rules";

export const shiftRuleRoutes = new Hono<AppEnv>()
  .use("*", requireManager("schedule"))
  .get("/", async (c) => c.json(await getRulesView(db(c.env.DB), c.var.user.orgId)))
  .put("/draft", requireManager("settings"), async (c) => {
    const { rules } = SaveShiftRulesInput.parse(await c.req.json());
    const res = await saveRulesDraft(db(c.env.DB), c.var.user.orgId, rules);
    if ("error" in res) return c.json({ error: "invalid", message: res.error }, 422);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "shift_rules", id: ID, op: "update" }));
    return c.json(res);
  })
  .delete("/draft", requireManager("settings"), async (c) => {
    await discardRulesDraft(db(c.env.DB), c.var.user.orgId);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "shift_rules", id: ID, op: "update" }));
    return c.json({ ok: true });
  })
  .get("/preview", async (c) => {
    const res = await previewRules(db(c.env.DB), c.var.user.orgId);
    if (res === "no_draft") return c.json({ error: "no_draft", message: "There's no draft to publish." }, 409);
    return c.json(res);
  })
  .post("/publish", requireManager("settings"), async (c) => {
    const res = await publishRulesDraft(db(c.env.DB), c.var.user.orgId, { userId: c.var.user.userId, name: c.var.user.name });
    if (res === "no_draft") return c.json({ error: "no_draft", message: "There's no draft to publish." }, 409);
    setActivity(c, { entityId: res.id, subject: `Shift rules, version ${res.number}` });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "shift_rules", id: ID, op: "update" }));
    // Warnings everywhere change with the rules.
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "shift", id: "*", op: "update" }));
    return c.json(res);
  });
