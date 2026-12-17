/**
 * WhatsApp Business number (COM4, docs/adr/0013). Scribes message a dedicated number one to
 * one; Meta's webhook delivers each text here and the existing reader turns shift requests
 * into Tasks, exactly as when the Admin shares a message (docs/adr/0008). Ale chose to have
 * it built but switched off (2026-12-17): it does nothing until the Meta secrets are set and
 * Settings > Notifications and messaging turns it on. The message text is never stored.
 */
import { and, eq } from "drizzle-orm";
import type { AiRunner } from "../assistant/extract";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { toE164 } from "../notifications/sms";
import { b64urlEncode } from "../notifications/webpush";
import { tasksFromWhatsApp } from "./service";

export function whatsappConfigured(env: Bindings): boolean {
  return !!(env.WHATSAPP_APP_SECRET && env.WHATSAPP_VERIFY_TOKEN && env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID);
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Checks Meta's X-Hub-Signature-256 ("sha256=<hex HMAC of the raw body>") in constant time. */
export async function validSignature(secret: string, rawBody: string, header: string | undefined): Promise<boolean> {
  if (!header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = hex(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody))));
  const got = header.slice(7).toLowerCase();
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

export interface InboundText {
  id: string;
  from: string;
  text: string;
  phoneNumberId: string | null;
}

/** Pulls the text messages out of a webhook body; statuses, media and reactions are ignored. */
export function inboundTexts(body: unknown): InboundText[] {
  const out: InboundText[] = [];
  const entries = (body as { entry?: unknown[] })?.entry ?? [];
  for (const entry of entries as { changes?: { value?: Record<string, unknown> }[] }[]) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      const phoneNumberId = (v.metadata as { phone_number_id?: string } | undefined)?.phone_number_id ?? null;
      for (const m of (v.messages as { id?: string; from?: string; type?: string; text?: { body?: string } }[] | undefined) ?? []) {
        if (m.type === "text" && m.id && m.from && m.text?.body) out.push({ id: m.id, from: m.from, text: m.text.body, phoneNumberId });
      }
    }
  }
  return out;
}

/** Turns webhook messages into Tasks for the org that switched the number on. */
export async function handleInbound(env: Bindings, body: unknown): Promise<number> {
  if (!whatsappConfigured(env)) return 0;
  const msgs = inboundTexts(body).filter((m) => !m.phoneNumberId || m.phoneNumberId === env.WHATSAPP_PHONE_NUMBER_ID);
  if (!msgs.length) return 0;
  const d = db(env.DB);
  const org = await d
    .select({ orgId: schema.messagingSettings.orgId })
    .from(schema.messagingSettings)
    .where(eq(schema.messagingSettings.whatsappNumberOn, true))
    .get();
  if (!org) return 0;
  const scribes = await d
    .select({ id: schema.scribes.id, phone: schema.scribes.phone })
    .from(schema.scribes)
    .where(and(eq(schema.scribes.orgId, org.orgId), eq(schema.scribes.active, true)));
  let created = 0;
  for (const m of msgs) {
    // Meta retries deliveries; the message id makes each one count once.
    const claimed = await d.insert(schema.whatsappInbound).values({ messageId: m.id, orgId: org.orgId }).onConflictDoNothing().returning({ id: schema.whatsappInbound.messageId });
    if (!claimed[0]) continue;
    const from = toE164(`+${m.from.replace(/^\+/, "")}`);
    const scribe = scribes.find((s) => toE164(s.phone) === from);
    if (scribe) await d.update(schema.whatsappInbound).set({ fromScribeId: scribe.id }).where(eq(schema.whatsappInbound.messageId, m.id));
    try {
      const res = await tasksFromWhatsApp(env, org.orgId, env.AI as unknown as AiRunner, { text: m.text, fromScribeId: scribe?.id ?? null });
      created += res.created.length;
    } catch (err) {
      console.error("whatsapp inbound failed", err);
    }
  }
  return created;
}

/** A stable token for the webhook verify step, if the Admin wants one generated. */
export function newVerifyToken(): string {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(18)));
}
