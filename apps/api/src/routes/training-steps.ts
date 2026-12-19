/**
 * Training steps (readiness WS4, docs/adr/0057). Mounted at /api/training-steps:
 *   GET    /                         every path with its published version, draft and history
 *   POST   /                         { name } new path (a draft copy of the default path's steps)    settings
 *   PATCH  /:id                      { name?, isDefault? }                                               settings
 *   DELETE /:id                      archive a path (not the default)                                    settings
 *   PUT    /:id/draft                { steps } save the draft                                            settings
 *   DELETE /:id/draft                throw the draft away                                                settings
 *   GET    /:id/preview              what publishing changes and who keeps their version
 *   POST   /:id/publish              the draft becomes what new starts get                               settings
 * Every manager reads; changing steps needs the settings permission.
 */
import { Hono } from "hono";
import { z } from "zod";
import { SaveDraftInput, TrainingPathInput } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { db } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";
import { archivePath, createPath, discardDraft, listPaths, pathOf, previewPublish, publishDraft, saveDraft, updatePath } from "../training-steps/service";

const PatchInput = z.object({ name: TrainingPathInput.shape.name.optional(), isDefault: z.literal(true).optional() });

export const trainingStepRoutes = new Hono<AppEnv>()
  .use("*", requireManager("schedule"))
  .get("/", async (c) => c.json(await listPaths(db(c.env.DB), c.var.user.orgId)))
  .post("/", requireManager("settings"), async (c) => {
    const { name } = TrainingPathInput.parse(await c.req.json());
    const id = await createPath(db(c.env.DB), c.var.user.orgId, name);
    setActivity(c, { entityId: id, subject: name });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "training_path", id, op: "create" }));
    return c.json({ id }, 201);
  })
  .patch("/:id", requireManager("settings"), async (c) => {
    const patch = PatchInput.parse(await c.req.json());
    const res = await updatePath(db(c.env.DB), c.var.user.orgId, c.req.param("id"), patch);
    if (res === "not_found") return c.json({ error: "not_found" }, 404);
    if (res === "unpublished") return c.json({ error: "unpublished", message: "Publish this path before making it the default." }, 409);
    setActivity(c, { entityId: c.req.param("id"), subject: patch.name });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "training_path", id: c.req.param("id"), op: "update" }));
    return c.json({ ok: true });
  })
  .delete("/:id", requireManager("settings"), async (c) => {
    const res = await archivePath(db(c.env.DB), c.var.user.orgId, c.req.param("id"));
    if (res === "not_found") return c.json({ error: "not_found" }, 404);
    if (res === "default") return c.json({ error: "default", message: "Make another path the default first." }, 409);
    setActivity(c, { entityId: c.req.param("id") });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "training_path", id: c.req.param("id"), op: "delete" }));
    return c.json({ ok: true });
  })
  .put("/:id/draft", requireManager("settings"), async (c) => {
    const { steps } = SaveDraftInput.parse(await c.req.json());
    const res = await saveDraft(db(c.env.DB), c.var.user.orgId, c.req.param("id"), steps);
    if (res === "not_found") return c.json({ error: "not_found" }, 404);
    if ("error" in res) return c.json({ error: "invalid", message: res.error }, 422);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "training_path", id: c.req.param("id"), op: "update" }));
    return c.json(res);
  })
  .delete("/:id/draft", requireManager("settings"), async (c) => {
    if (!(await discardDraft(db(c.env.DB), c.var.user.orgId, c.req.param("id")))) return c.json({ error: "not_found" }, 404);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "training_path", id: c.req.param("id"), op: "update" }));
    return c.json({ ok: true });
  })
  .get("/:id/preview", async (c) => {
    const res = await previewPublish(db(c.env.DB), c.var.user.orgId, c.req.param("id"));
    if (res === "not_found") return c.json({ error: "not_found" }, 404);
    if (res === "no_draft") return c.json({ error: "no_draft", message: "There's no draft to publish." }, 409);
    return c.json(res);
  })
  .post("/:id/publish", requireManager("settings"), async (c) => {
    const d = db(c.env.DB);
    const p = await pathOf(d, c.var.user.orgId, c.req.param("id"));
    const res = await publishDraft(d, c.var.user.orgId, c.req.param("id"), { userId: c.var.user.userId, name: c.var.user.name });
    if (res === "not_found") return c.json({ error: "not_found" }, 404);
    if (res === "no_draft") return c.json({ error: "no_draft", message: "There's no draft to publish." }, 409);
    setActivity(c, { entityId: c.req.param("id"), subject: `${p?.name ?? "Training steps"}, version ${res.number}` });
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "training_path", id: c.req.param("id"), op: "update" }));
    return c.json(res);
  });
