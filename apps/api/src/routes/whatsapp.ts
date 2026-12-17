/**
 * WhatsApp shift requests (docs/adr/0008). Mounted at /api/whatsapp:
 *   POST /tasks   admin: { text, fromScribeId? } shared or pasted WhatsApp messages; each shift
 *                 request in them becomes an open Task. Returns { created, duplicates }.
 */
import { Hono } from "hono";
import { z } from "zod";
import { patientSafe } from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import type { AiRunner } from "../assistant/extract";
import type { AppEnv } from "../env";
import { tasksFromWhatsApp } from "../whatsapp/service";

export const WhatsAppTasksInput = z.object({
  // Pasted messages are checked before the AI reads them (docs/adr/0015).
  text: patientSafe(z.string().trim().min(1).max(20_000)),
  fromScribeId: z.string().nullable().optional(),
});

export const whatsappRoutes = new Hono<AppEnv>().post("/tasks", requireAdmin(), async (c) => {
  const input = WhatsAppTasksInput.parse(await c.req.json());
  try {
    return c.json(await tasksFromWhatsApp(c.env, c.var.user.orgId, c.env.AI as unknown as AiRunner, input));
  } catch (e) {
    console.error("whatsapp tasks", e);
    return c.json({ error: "ai_unavailable" }, 502);
  }
});
