/**
 * Reply YES to claim (COM6, docs/adr/0026). An urgent Open Shift text to a Scribe ends with
 * "Reply YES to take it." and is recorded in sms_offers. When that number texts back YES within
 * SMS_OFFER_HOURS, Roster takes the Shift for them with the portal's rules (shift-tools/pickup.ts):
 * claims a First Claim Shift, otherwise asks for it, and texts back what happened.
 *
 * Texts are off until Ale turns them on (Settings > Notifications and messaging) and sets the
 * provider's secrets; the inbound webhook (/webhooks/sms) answers 404 until then. Twilio requests
 * are checked with X-Twilio-Signature (HMAC-SHA1 with the auth token); Telnyx with its Ed25519
 * signature (TELNYX_PUBLIC_KEY).
 */
import { and, desc, eq, gte, isNull } from "drizzle-orm";
import { isYes, SMS_OFFER_HOURS, smsReplyText } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { shiftLabel } from "../activity/record";
import { inActiveCompany } from "../company/active";
import { offerFrom, smsFromNumber } from "../company/numbers";
import { getMessagingSettings } from "../notifications/settings";
import { sendSms, smsConfigured, toE164 } from "../notifications/sms";
import { takeShift } from "./pickup";

const o = schema.smsOffers;

export async function recordOffer(env: Bindings, r: { orgId: string; scribeId: string; userId: string; shiftId: string; phone: string; fromNumber?: string | null }): Promise<void> {
  try {
    await db(env.DB).insert(o).values({ id: newId("smo"), ...r });
  } catch (err) {
    console.error("sms offer not recorded", err);
  }
}

export type ReplyOutcome = Parameters<typeof smsReplyText>[0] | "ignored";

/**
 * Handles one inbound text. Returns what happened and the reply text (null = no reply, e.g. not a
 * YES: carriers handle STOP and HELP themselves).
 */
export async function handleReply(
  env: Bindings,
  from: string,
  body: string,
  exec: { waitUntil(p: Promise<unknown>): void },
  now = Date.now(),
  /** The number they texted: only offers sent from it count, so companies never answer for each other. */
  to: string | null = null,
): Promise<{ outcome: ReplyOutcome; reply: string | null; orgId: string | null }> {
  if (!isYes(body)) return { outcome: "ignored", reply: null, orgId: null };
  const phone = toE164(from);
  if (!phone) return { outcome: "ignored", reply: null, orgId: null };
  const d = db(env.DB);
  const since = new Date(now - SMS_OFFER_HOURS * 3_600_000).toISOString();
  const offer = await d
    .select({ id: o.id, orgId: o.orgId, scribeId: o.scribeId, userId: o.userId, shiftId: o.shiftId, name: schema.users.name })
    .from(o)
    .innerJoin(schema.users, eq(schema.users.id, o.userId))
    .where(and(eq(o.phone, phone), offerFrom(env, to), isNull(o.answeredAt), gte(o.sentAt, since), inActiveCompany(o.orgId)))
    .orderBy(desc(o.sentAt))
    .get();
  if (!offer) return { outcome: "no_offer", reply: smsReplyText("no_offer", null), orgId: null };
  const label = ((await shiftLabel(d, offer.orgId, offer.shiftId)) ?? "").replace(/ · [^·]+$/, "") || null;
  const res = await takeShift(env, { orgId: offer.orgId, userId: offer.userId, name: offer.name, exec }, offer.scribeId, offer.shiftId);
  let outcome: Parameters<typeof smsReplyText>[0];
  let reason: string | undefined;
  if (res.ok) outcome = res.kind === "claimed" ? "claimed" : "requested";
  else if (res.error === "already_filled") outcome = "taken";
  else if (res.error === "not_open" || res.error === "not_found") outcome = "not_open";
  else {
    outcome = "blocked";
    reason = res.message ?? BLOCK_REASON[res.error];
  }
  await d.update(o).set({ answeredAt: nowIso(), outcome }).where(eq(o.id, offer.id));
  return { outcome, reply: smsReplyText(outcome, label, reason), orgId: offer.orgId };
}

const BLOCK_REASON: Record<string, string> = {
  conflict: "it overlaps another of your shifts",
  in_training: "you can pick up shifts once you start solo",
  on_probation: "picking up shifts is paused for you",
  inactive: "your profile isn't active",
  waitlist_hold: "scribes on the waitlist have it for now",
};

/** Sends the reply text, from the number they texted (else the company's). */
export async function sendReply(env: Bindings, orgId: string, to: string, text: string, from: string | null = null): Promise<void> {
  const s = await getMessagingSettings(env, orgId);
  const number = from ?? (await smsFromNumber(env, orgId));
  if (!s.smsOn || !s.smsProvider || !number || !smsConfigured(env, s.smsProvider, number)) return;
  const res = await sendSms(env, s.smsProvider, number, to, text);
  if (!res.ok) console.error("sms reply failed", res.error);
}

/** Inbound texts are accepted only once a provider is configured (secrets present). */
export function inboundProvider(env: Bindings): "twilio" | "telnyx" | null {
  if (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN) return "twilio";
  if (env.TELNYX_API_KEY && env.TELNYX_PUBLIC_KEY) return "telnyx";
  return null;
}

const b64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Twilio: base64(HMAC-SHA1(authToken, url + each param name and value, sorted by name)). */
export async function validTwilioSignature(authToken: string, url: string, params: Record<string, string>, signature: string | undefined): Promise<boolean> {
  if (!signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(authToken), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = b64(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  if (mac.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < mac.length; i++) diff |= mac.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

/** Telnyx: Ed25519 over "timestamp|body" with the account's public key; rejects stale timestamps (5 min). */
export async function validTelnyxSignature(publicKeyB64: string, raw: string, signature: string | undefined, timestamp: string | undefined, now = Date.now()): Promise<boolean> {
  if (!signature || !timestamp || Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  try {
    const key = await crypto.subtle.importKey("raw", unb64(publicKeyB64), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, unb64(signature), new TextEncoder().encode(`${timestamp}|${raw}`));
  } catch {
    return false;
  }
}
