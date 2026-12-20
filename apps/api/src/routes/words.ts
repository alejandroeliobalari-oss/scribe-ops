/**
 * Words and starter kits (readiness WS6, docs/adr/0066). Mounted at /api/words:
 *   GET  /                 any manager: the company's words (also on /api/me for everyone)
 *   PUT  /                 settings: { worker?, place?, provider? } each { one, many }
 *   GET  /kits/:kit        settings: what applying a starter kit would change
 *   POST /kits/:kit        settings: apply it (parts needing another permission are skipped)
 * Saves of PUT / show in Settings history (admin/settings-history.ts, area "words").
 */
import { Hono } from "hono";
import { StarterKitId, WordsInput, STARTER_KIT_INFO } from "@scribe-ops/shared";
import { requireManager } from "../auth/session";
import { db } from "../db/client";
import type { AppEnv } from "../env";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { getWords, saveOwnWords } from "../words/service";
import { KitError, applyKit, previewKit } from "../words/kits";

export const wordsRoutes = new Hono<AppEnv>()
  .get("/", requireManager(), async (c) => c.json(await getWords(db(c.env.DB), c.var.user.orgId)))
  .put("/", requireManager("settings"), async (c) => {
    const parsed = WordsInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Check the words and try again." }, 400);
    const d = db(c.env.DB);
    await saveOwnWords(d, c.var.user.orgId, parsed.data);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "words", id: "words", op: "update" }));
    return c.json(await getWords(d, c.var.user.orgId));
  })
  .get("/kits/:kit", requireManager("settings"), async (c) => {
    const kit = StarterKitId.safeParse(c.req.param("kit"));
    if (!kit.success) return c.json({ error: "not_found" }, 404);
    return c.json(await previewKit(db(c.env.DB), c.var.user, kit.data));
  })
  .post("/kits/:kit", requireManager("settings"), async (c) => {
    const kit = StarterKitId.safeParse(c.req.param("kit"));
    if (!kit.success) return c.json({ error: "not_found" }, 404);
    try {
      const res = await applyKit(db(c.env.DB), c.var.user, kit.data);
      setActivity(c, { entityType: "settings", entityId: kit.data, summary: `Applied the ${STARTER_KIT_INFO[kit.data].name} starter kit` });
      const orgId = c.var.user.orgId;
      c.executionCtx.waitUntil(
        Promise.all([
          emitLive(c.env, orgId, { entity: "words", id: "words", op: "update" }),
          emitLive(c.env, orgId, { entity: "team", id: "roles", op: "update" }),
          emitLive(c.env, orgId, { entity: "shift_rules", id: "draft", op: "update" }),
          emitLive(c.env, orgId, { entity: "training_path", id: res.pathId ?? "paths", op: "update" }),
          emitLive(c.env, orgId, { entity: "credential", id: "types", op: "update" }),
        ]),
      );
      return c.json(res);
    } catch (e) {
      if (e instanceof KitError) return c.json({ error: "invalid_input", message: e.message }, 400);
      throw e;
    }
  });
