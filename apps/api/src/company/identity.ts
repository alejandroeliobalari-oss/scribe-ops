/**
 * Who a company is to the people it writes to (multi-company M6, docs/adr/0073): its name, logo,
 * web address and sender name. Every email, text and link sent for a company takes them from
 * here, never from env.APP_URL or a fixed name (company/identity.test.ts checks).
 *
 * Kept for a short while per database, like the time zone (org-zone.ts): a job may send dozens of
 * emails for one company, and these rarely change.
 */
import { eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { companyUrl, logoUrl } from "./address";

export interface CompanyIdentity {
  orgId: string;
  name: string;
  /** The company's web address, no trailing slash. */
  appUrl: string;
  /** Full address of the logo, or null. */
  logoUrl: string | null;
  /** The name automatic emails come from; null = the Gmail account's own. */
  senderName: string | null;
  signInDomains: string[] | null;
}

const TTL_MS = 30_000;
const caches = new WeakMap<object, Map<string, { v: CompanyIdentity; at: number }>>();

function cacheOf(DB: D1Database) {
  let m = caches.get(DB);
  if (!m) caches.set(DB, (m = new Map()));
  return m;
}

export async function companyIdentity(env: Bindings, orgId: string, now = Date.now()): Promise<CompanyIdentity> {
  const cache = cacheOf(env.DB);
  const hit = cache.get(orgId);
  if (hit && now - hit.at < TTL_MS) return hit.v;
  const o = schema.orgs;
  const row = await db(env.DB)
    .select({ name: o.name, slug: o.slug, logoKey: o.logoKey, senderName: o.noticeSenderName, signInDomains: o.signInDomains })
    .from(o)
    .where(eq(o.id, orgId))
    .get();
  const appUrl = (companyUrl(env, row?.slug ?? null) ?? "").replace(/\/$/, "");
  const logo = row ? logoUrl(row) : null;
  const v: CompanyIdentity = {
    orgId,
    name: row?.name ?? "Roster",
    appUrl,
    logoUrl: logo ? `${appUrl}${logo}` : null,
    senderName: row?.senderName ?? null,
    signInDomains: row?.signInDomains?.length ? row.signInDomains : null,
  };
  cache.set(orgId, { v, at: now });
  return v;
}

/** The company's web address, no trailing slash. */
export const companyAppUrl = async (env: Bindings, orgId: string): Promise<string> => (await companyIdentity(env, orgId)).appUrl;

/** Call after changing a company's name, logo, sender name or sign-in rule. */
export function forgetIdentity(env: Bindings, orgId: string): void {
  cacheOf(env.DB).delete(orgId);
}
