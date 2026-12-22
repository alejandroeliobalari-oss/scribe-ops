/** Settings > Company (multi-company M6, docs/adr/0073): name, sender name, logo and sign-in rule. */
import { and, eq, isNull, notInArray } from "drizzle-orm";
import { emailMatchesDomains, type CompanyDetailsInput, type CompanySettings } from "@scribe-ops/shared";
import { db, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { getGoogleConnection } from "../google/token";
import { getMessagingSettings } from "../notifications/settings";
import { companyById, companyUrl, logoUrl, multiCompany } from "./address";
import { forgetIdentity } from "./identity";
import { companyNumbers, sharedSmsNumber } from "./numbers";

const o = schema.orgs;
const logos = schema.companyLogos;

export async function companySettings(env: Bindings, orgId: string): Promise<CompanySettings | null> {
  const [org, extra, google, numbers, messaging] = await Promise.all([
    companyById(env.DB, orgId),
    db(env.DB).select({ senderName: o.noticeSenderName }).from(o).where(eq(o.id, orgId)).get(),
    getGoogleConnection(env, orgId),
    companyNumbers(env, orgId),
    getMessagingSettings(env, orgId),
  ]);
  if (!org) return null;
  const shared = sharedSmsNumber(env);
  return {
    name: org.name,
    senderName: extra?.senderName ?? null,
    address: multiCompany(env) && org.slug ? companyUrl(env, org.slug).replace(/^https:\/\//, "") : null,
    logoUrl: logoUrl(org),
    signInDomains: org.signInDomains ?? [],
    gmail: google?.email ?? null,
    sms: { kind: numbers.smsNumber ? "own" : shared ? "shared" : "none", number: numbers.smsNumber ?? shared, on: messaging.smsOn },
    whatsapp: { kind: numbers.whatsappPhoneNumberId ? "own" : env.WHATSAPP_PHONE_NUMBER_ID ? "shared" : "none", number: numbers.whatsappNumber, on: messaging.whatsappNumberOn },
  };
}

export async function saveCompanyDetails(env: Bindings, orgId: string, input: CompanyDetailsInput): Promise<void> {
  await db(env.DB).update(o).set({ name: input.name, noticeSenderName: input.senderName || null }).where(eq(o.id, orgId));
  forgetIdentity(env, orgId);
}

/** Saves (or removes, with null) the logo. Its version changes each time, so no one sees an old copy. */
export async function saveLogo(env: Bindings, orgId: string, dataUrl: string | null): Promise<void> {
  const d = db(env.DB);
  if (dataUrl === null) {
    await d.batch([d.delete(logos).where(eq(logos.orgId, orgId)), d.update(o).set({ logoKey: null }).where(eq(o.id, orgId))]);
  } else {
    const at = nowIso();
    await d.batch([
      d.insert(logos).values({ orgId, dataUrl, updatedAt: at }).onConflictDoUpdate({ target: logos.orgId, set: { dataUrl, updatedAt: at } }),
      d.update(o).set({ logoKey: Date.parse(at).toString(36) }).where(eq(o.id, orgId)),
    ]);
  }
  forgetIdentity(env, orgId);
}

export async function readLogo(env: Bindings, orgId: string): Promise<{ bytes: Uint8Array; type: string } | null> {
  const row = await db(env.DB).select({ dataUrl: logos.dataUrl }).from(logos).where(eq(logos.orgId, orgId)).get();
  const m = row?.dataUrl.match(/^data:(image\/(?:png|jpeg));base64,(.+)$/);
  if (!m) return null;
  return { bytes: Uint8Array.from(atob(m[2]!), (ch) => ch.charCodeAt(0)), type: m[1]! };
}

/** Staff (managers and active Scribes) whose sign-in email a rule would refuse. Client and Provider logins are exempt. */
export async function lockedOutBy(env: Bindings, orgId: string, domains: string[]): Promise<{ name: string; email: string }[]> {
  if (!domains.length) return [];
  const d = db(env.DB);
  const u = schema.users;
  const s = schema.scribes;
  const [users, scribes] = await Promise.all([
    d.select({ name: u.name, email: u.email, role: u.role }).from(u).where(and(eq(u.orgId, orgId), isNull(u.removedAt), notInArray(u.role, ["client", "provider"]))),
    d.select({ name: s.name, email: s.workEmail, active: s.active }).from(s).where(eq(s.orgId, orgId)),
  ]);
  // A Scribe who left may keep a user row: they aren't locked out of anything they still use.
  const left = new Set(scribes.filter((x) => !x.active).map((x) => x.email.toLowerCase()));
  const out = new Map<string, { name: string; email: string }>();
  for (const p of [...users.filter((x) => x.role !== "scribe" || !left.has(x.email.toLowerCase())), ...scribes.filter((x) => x.active)]) {
    if (!emailMatchesDomains(p.email, domains)) out.set(p.email.toLowerCase(), { name: p.name, email: p.email });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveSignInRule(env: Bindings, orgId: string, domains: string[]): Promise<void> {
  await db(env.DB).update(o).set({ signInDomains: domains.length ? domains : null }).where(eq(o.id, orgId));
  forgetIdentity(env, orgId);
}
