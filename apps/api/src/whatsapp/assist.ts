/**
 * WhatsApp helpers that only draft text; the Admin copies it into WhatsApp and sends it
 * (docs/adr/0002, 0006):
 * - Reply drafts (AI4): after a shared message became a Task, a short reply for the Scribe,
 *   based on what happened to the Task and its Shift. The original message isn't stored
 *   (docs/adr/0008), so the draft is built from the Task alone.
 * - Spanish Announcements (AI10): the Open Shift Announcement in Spanish too.
 */
import { and, eq } from "drizzle-orm";
import { templateReply, type ReplyDraft } from "@scribe-ops/shared";
import { AI_MODEL, readResponse, type AiRunner } from "../assistant/extract";
import { maskPatientIdentifiers } from "../assistant/scrub";
import { shiftLabel } from "../activity/record";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

function kindOf(title: string): "pick_up" | "drop" | "swap" | "other" {
  if (/wants to pick up/i.test(title)) return "pick_up";
  if (/wants to drop/i.test(title)) return "drop";
  if (/wants to swap/i.test(title)) return "swap";
  return "other";
}

function textOf(out: unknown): string | null {
  const r = (out as { response?: unknown } | null)?.response;
  if (typeof r === "string") return r.trim();
  const parsed = readResponse(out) as { text?: string } | null;
  return parsed?.text?.trim() ?? null;
}

export async function replyDraft(env: Bindings, orgId: string, taskId: string, ai: AiRunner | null): Promise<ReplyDraft | null> {
  const d = db(env.DB);
  const task = await d.select().from(schema.tasks).where(and(eq(schema.tasks.id, taskId), eq(schema.tasks.orgId, orgId))).get();
  if (!task) return null;
  const [scribe, shift] = await Promise.all([
    task.scribeId ? d.select({ name: schema.scribes.name }).from(schema.scribes).where(eq(schema.scribes.id, task.scribeId)).get() : null,
    task.shiftId ? d.select({ scribeId: schema.shifts.scribeId }).from(schema.shifts).where(eq(schema.shifts.id, task.shiftId)).get() : null,
  ]);
  const label = task.shiftId ? ((await shiftLabel(d, orgId, task.shiftId)) ?? "").replace(/ · [^·]+$/, "") : null;
  const base = templateReply({
    scribeFirstName: scribe?.name.trim().split(/\s+/)[0] ?? null,
    kind: kindOf(task.title),
    taskStatus: task.status,
    shiftLabel: label || null,
    shiftScribeIsSender: shift && task.scribeId ? shift.scribeId === task.scribeId : null,
  });
  if (!ai) return { text: base, source: "template" };
  try {
    const out = await ai.run(AI_MODEL, {
      messages: [
        {
          role: "system",
          content:
            "You rewrite a short WhatsApp reply from a scribe team's manager to a scribe. Keep every fact (names, dates, times, places) exactly, keep it under 300 characters, warm and plain, at most one emoji. Never add patient information or health details. Reply with the message text only.",
        },
        { role: "user", content: `Request: ${task.title}\nWhat happened: ${task.status === "open" ? "still being handled" : task.status}\nDraft: ${base}` },
      ],
      max_tokens: 200,
    });
    const text = textOf(out);
    if (!text || text.length > 400) return { text: base, source: "template" };
    return { text: maskPatientIdentifiers(text.replace(/^"|"$/g, "")), source: "ai" };
  } catch {
    return { text: base, source: "template" };
  }
}

/** Spanish version of an Announcement, keeping names, times, prices, emojis and line breaks. */
export async function translateAnnouncement(ai: AiRunner, text: string): Promise<string> {
  const out = await ai.run(AI_MODEL, {
    messages: [
      {
        role: "system",
        content:
          "Translate the user's WhatsApp announcement for medical scribes into natural Latin American Spanish. Keep names of people, clinics and providers, dates, times, dollar amounts, emojis, asterisks and line breaks exactly as they are. Reply with the translation only.",
      },
      { role: "user", content: text },
    ],
    max_tokens: 1200,
  });
  const t = textOf(out);
  if (!t) throw new Error("no translation");
  return t;
}
