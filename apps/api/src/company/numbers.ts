/**
 * Text and WhatsApp numbers per company (multi-company M6, docs/adr/0073). A company either has
 * its own number or uses Roster's shared one (the env secrets). Inbound messages find their
 * company by the number they were sent to; on the shared number, by who sent them.
 *
 * All numbers live on Roster's own provider accounts, so a company can't claim one by typing it:
 * setCompanyNumbers() is for Roster staff (the owner console), not for a company's managers.
 */
import { and, eq, isNull, like, ne, or } from "drizzle-orm";
import type { CompanyNumber, CompanyNumbersInput } from "@scribe-ops/shared";
import { db, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { getMessagingSettings } from "../notifications/settings";
import { toE164 } from "../notifications/sms";

const n = schema.companyNumbers;

export interface CompanyNumbers {
  smsNumber: string | null;
  whatsappPhoneNumberId: string | null;
  whatsappNumber: string | null;
}

/** The company's own numbers; nulls where it uses the shared one. */
export async function companyNumbers(env: Bindings, orgId: string): Promise<CompanyNumbers> {
  const row = await db(env.DB)
    .select({ smsNumber: n.smsNumber, whatsappPhoneNumberId: n.whatsappPhoneNumberId, whatsappNumber: n.whatsappNumber })
    .from(n)
    .where(eq(n.orgId, orgId))
    .get();
  return row ?? { smsNumber: null, whatsappPhoneNumberId: null, whatsappNumber: null };
}

export const sharedSmsNumber = (env: Bindings): string | null => toE164(env.SMS_FROM_NUMBER);

/** Which numbers a company uses and whether it switched them on: for its own Settings and for the owner console. */
export async function numberViews(env: Bindings, orgId: string): Promise<{ sms: CompanyNumber; whatsapp: CompanyNumber; own: CompanyNumbers }> {
  const [own, messaging] = await Promise.all([companyNumbers(env, orgId), getMessagingSettings(env, orgId)]);
  const shared = sharedSmsNumber(env);
  return {
    sms: { kind: own.smsNumber ? "own" : shared ? "shared" : "none", number: own.smsNumber ?? shared, on: messaging.smsOn },
    whatsapp: { kind: own.whatsappPhoneNumberId ? "own" : env.WHATSAPP_PHONE_NUMBER_ID ? "shared" : "none", number: own.whatsappNumber, on: messaging.whatsappNumberOn },
    own,
  };
}

/** The number this company's texts go out from: its own, else the shared one, else none. */
export async function smsFromNumber(env: Bindings, orgId: string): Promise<string | null> {
  return (await companyNumbers(env, orgId)).smsNumber ?? env.SMS_FROM_NUMBER ?? null;
}

export type SetNumbersResult = { ok: true } | { ok: false; reason: "shared_number" | "taken"; field: "smsNumber" | "whatsappPhoneNumberId"; message: string };

/** Assigns a company's own numbers (Roster staff only). Refuses the shared number and another company's. */
export async function setCompanyNumbers(env: Bindings, orgId: string, input: CompanyNumbersInput): Promise<SetNumbersResult> {
  if (input.smsNumber && input.smsNumber === sharedSmsNumber(env))
    return { ok: false, reason: "shared_number", field: "smsNumber", message: "That's Roster's shared number. Leave this empty to use it." };
  if (input.whatsappPhoneNumberId && input.whatsappPhoneNumberId === env.WHATSAPP_PHONE_NUMBER_ID)
    return { ok: false, reason: "shared_number", field: "whatsappPhoneNumberId", message: "That's Roster's shared WhatsApp number. Leave this empty to use it." };
  const d = db(env.DB);
  for (const field of ["smsNumber", "whatsappPhoneNumberId"] as const) {
    const v = input[field];
    if (v && (await d.select({ orgId: n.orgId }).from(n).where(and(eq(n[field], v), ne(n.orgId, orgId))).get()))
      return { ok: false, reason: "taken", field, message: "Another company already has that number." };
  }
  const set = { smsNumber: input.smsNumber, whatsappPhoneNumberId: input.whatsappPhoneNumberId, whatsappNumber: input.whatsappNumber, updatedAt: nowIso() };
  await d.insert(n).values({ orgId, ...set }).onConflictDoUpdate({ target: n.orgId, set });
  return { ok: true };
}

export interface WhatsAppCompany {
  orgId: string;
  scribeId: string | null;
}

/**
 * The companies a WhatsApp message may belong to: the owner of the number it was sent to, or, on
 * the shared number, the companies using it that have an active Scribe with the sender's phone.
 * An unknown sender on the shared number belongs to the only company using it, else to no one.
 * Only companies that are active and switched WhatsApp on count.
 */
export async function whatsappCompanies(env: Bindings, phoneNumberId: string | null, fromPhone: string | null): Promise<WhatsAppCompany[]> {
  const d = db(env.DB);
  const ms = schema.messagingSettings;
  const o = schema.orgs;
  const shared = !phoneNumberId || phoneNumberId === env.WHATSAPP_PHONE_NUMBER_ID;
  const using = await d
    .select({ orgId: ms.orgId })
    .from(ms)
    .innerJoin(o, eq(o.id, ms.orgId))
    .leftJoin(n, eq(n.orgId, ms.orgId))
    .where(and(eq(ms.whatsappNumberOn, true), eq(o.status, "active"), shared ? isNull(n.whatsappPhoneNumberId) : eq(n.whatsappPhoneNumberId, phoneNumberId)));
  if (!using.length) return [];
  const orgIds = new Set(using.map((u) => u.orgId));
  const s = schema.scribes;
  // Phones are kept as typed, so narrow by the last four digits here and compare properly below.
  const last4 = fromPhone?.slice(-4);
  const scribes = last4
    ? (await d.select({ id: s.id, orgId: s.orgId, phone: s.phone }).from(s).where(and(eq(s.active, true), like(s.phone, `%${last4}%`)))).filter((r) => orgIds.has(r.orgId) && toE164(r.phone) === fromPhone)
    : [];
  if (scribes.length) {
    const first = new Map<string, string>();
    for (const r of scribes) if (!first.has(r.orgId)) first.set(r.orgId, r.id);
    return [...first].map(([orgId, scribeId]) => ({ orgId, scribeId }));
  }
  return using.length === 1 ? [{ orgId: using[0]!.orgId, scribeId: null }] : [];
}

/** Matches offers texted from `to` (both ends of the conversation). No `to` = the shared number. */
export function offerFrom(env: Bindings, to: string | null | undefined) {
  const f = schema.smsOffers.fromNumber;
  const number = toE164(to) ?? sharedSmsNumber(env);
  if (!number) return isNull(f);
  return number === sharedSmsNumber(env) ? or(isNull(f), eq(f, number))! : eq(f, number);
}
