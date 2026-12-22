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
import { whatsappCompanies, type CompanyNumbers } from "../company/numbers";
import { notify, SENIOR_MANAGERS } from "../notifications/notify";
import { toE164 } from "../notifications/sms";
import { b64urlEncode } from "../notifications/webpush";
import { tasksFromWhatsApp } from "./service";

/** Meta's keys are set, so the webhook answers. One set for every number on Roster's account. */
export function whatsappKeysSet(env: Bindings): boolean {
  return !!(env.WHATSAPP_APP_SECRET && env.WHATSAPP_VERIFY_TOKEN && env.WHATSAPP_ACCESS_TOKEN);
}

/** This company can receive WhatsApp messages: the keys are set, and it has its own number or a shared one exists. */
export function whatsappConfigured(env: Bindings, own: Pick<CompanyNumbers, "whatsappPhoneNumberId">): boolean {
  return whatsappKeysSet(env) && !!(own.whatsappPhoneNumberId || env.WHATSAPP_PHONE_NUMBER_ID);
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

/**
 * Turns webhook messages into Tasks. Each message goes to the company whose number it was sent
 * to; on the shared number, to the sender's company (company/numbers.ts, docs/adr/0073). When the
 * sender works for several companies on the shared number, Roster doesn't guess, because a wrong
 * guess shows one company another's message: each company's managers are asked to check with them.
 */
export async function handleInbound(env: Bindings, body: unknown): Promise<number> {
  if (!whatsappKeysSet(env)) return 0;
  const d = db(env.DB);
  let created = 0;
  for (const m of inboundTexts(body)) {
    const from = toE164(`+${m.from.replace(/^\+/, "")}`);
    const companies = await whatsappCompanies(env, m.phoneNumberId, from);
    if (!companies.length) {
      console.warn("whatsapp message for no company", m.id);
      continue;
    }
    const only = companies.length === 1 ? companies[0]! : null;
    // Meta retries deliveries; the message id makes each one count once.
    const claimed = await d
      .insert(schema.whatsappInbound)
      .values({ messageId: m.id, orgId: companies[0]!.orgId, fromScribeId: companies[0]!.scribeId })
      .onConflictDoNothing()
      .returning({ id: schema.whatsappInbound.messageId });
    if (!claimed[0]) continue;
    try {
      if (only) {
        const res = await tasksFromWhatsApp(env, only.orgId, env.AI as unknown as AiRunner, { text: m.text, fromScribeId: only.scribeId });
        created += res.created.length;
      } else {
        for (const c of companies) await askThem(env, c.orgId, c.scribeId!, m.id);
      }
    } catch (err) {
      console.error("whatsapp inbound failed", err);
    }
  }
  return created;
}

/** Tells a company's managers a message arrived that Roster couldn't file. Says nothing of the other company. */
async function askThem(env: Bindings, orgId: string, scribeId: string, messageId: string): Promise<void> {
  const s = await db(env.DB).select({ name: schema.scribes.name }).from(schema.scribes).where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.id, scribeId))).get();
  await notify(env, {
    orgId,
    to: SENIOR_MANAGERS,
    kind: "system_alert",
    title: `${s?.name ?? "Someone"} sent a WhatsApp message Roster couldn't file`,
    body: "It may not be for your team. Ask them if they need a shift change.",
    link: `/scribes/${scribeId}`,
    dedupeKey: `whatsapp-unfiled:${orgId}:${messageId}`,
  });
}

/** A stable token for the webhook verify step, if the Admin wants one generated. */
export function newVerifyToken(): string {
  return b64urlEncode(crypto.getRandomValues(new Uint8Array(18)));
}
