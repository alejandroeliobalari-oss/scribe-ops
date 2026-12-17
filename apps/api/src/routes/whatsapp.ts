/**
 * WhatsApp shift requests (docs/adr/0008). Mounted at /api/whatsapp:
 *   POST /tasks                admin: { text, fromScribeId? } shared or pasted WhatsApp messages; each shift
 *                              request in them becomes an open Task. Returns { created, duplicates }.
 *   POST /tasks/:id/reply      admin: a draft reply to paste back into WhatsApp (AI4)
 *   POST /translate            admin: { text, to: "es" } the Announcement in Spanish (AI10)
 *
 * Plus the WhatsApp Business number webhook (COM4), mounted at /webhooks/whatsapp outside /api
 * (public, signed by Meta); switched off until Ale turns it on (docs/adr/0013).
 */
import { Hono } from "hono";
import { z } from "zod";
import { TranslateInput, patientSafe } from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import type { AiRunner } from "../assistant/extract";
import type { AppEnv } from "../env";
import { tasksFromWhatsApp } from "../whatsapp/service";
import { replyDraft, translateAnnouncement } from "../whatsapp/assist";
import { handleInbound, validSignature, whatsappConfigured } from "../whatsapp/business";

export const WhatsAppTasksInput = z.object({
  // Pasted messages are checked before the AI reads them (docs/adr/0015).
  text: patientSafe(z.string().trim().min(1).max(20_000)),
  fromScribeId: z.string().nullable().optional(),
});

export const whatsappRoutes = new Hono<AppEnv>()
  .post("/tasks", requireAdmin(), async (c) => {
    const input = WhatsAppTasksInput.parse(await c.req.json());
    try {
      return c.json(await tasksFromWhatsApp(c.env, c.var.user.orgId, c.env.AI as unknown as AiRunner, input));
    } catch (e) {
      console.error("whatsapp tasks", e);
      return c.json({ error: "ai_unavailable" }, 502);
    }
  })
  .post("/tasks/:id/reply", requireAdmin(), async (c) => {
    const draft = await replyDraft(c.env, c.var.user.orgId, c.req.param("id"), (c.env.AI as unknown as AiRunner) ?? null);
    if (!draft) return c.json({ error: "not_found" }, 404);
    return c.json(draft);
  })
  .post("/translate", requireAdmin(), async (c) => {
    const input = TranslateInput.parse(await c.req.json());
    try {
      return c.json({ text: await translateAnnouncement(c.env.AI as unknown as AiRunner, input.text), to: input.to });
    } catch (e) {
      console.error("translate", e);
      return c.json({ error: "ai_unavailable" }, 502);
    }
  });

/** Meta's webhook for the WhatsApp Business number. Answers 404 while it is switched off. */
export const whatsappWebhook = new Hono<AppEnv>()
  .get("/", (c) => {
    if (!whatsappConfigured(c.env)) return c.text("not found", 404);
    const mode = c.req.query("hub.mode");
    const token = c.req.query("hub.verify_token");
    if (mode === "subscribe" && token === c.env.WHATSAPP_VERIFY_TOKEN) return c.text(c.req.query("hub.challenge") ?? "");
    return c.text("forbidden", 403);
  })
  .post("/", async (c) => {
    if (!whatsappConfigured(c.env)) return c.text("not found", 404);
    const raw = await c.req.text();
    if (!(await validSignature(c.env.WHATSAPP_APP_SECRET!, raw, c.req.header("x-hub-signature-256")))) return c.text("bad signature", 401);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.text("bad json", 400);
    }
    // Answer Meta at once (it retries slow webhooks); read the messages after.
    c.executionCtx.waitUntil(
      handleInbound(c.env, body).catch((e) => console.error("whatsapp webhook", e)),
    );
    return c.text("ok");
  });
