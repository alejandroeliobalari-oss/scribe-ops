/**
 * Which company an address belongs to (docs/adr/0067).
 *
 * With ROSTER_DOMAIN set (say "rosterapp.com"), every company has its own address,
 * `<slug>.rosterapp.com`; the bare domain, `www.` and `auth.` are the shared root, where Google
 * sign-in finishes and "Pick your company" lives. Without ROSTER_DOMAIN (today's workers.dev
 * site, staging and local dev) there is one address for everything ("single" mode) and the
 * company comes from the session, as before.
 */
import type { Context, MiddlewareHandler } from "hono";
import { eq } from "drizzle-orm";
import { trimChar, type CompanyBrand, type CompanyStatus } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { AppEnv, Bindings } from "../env";

export type Address =
  | { mode: "single" }
  | { mode: "root" }
  | { mode: "company"; org: CompanyRow }
  | { mode: "unknown"; slug: string };

export interface CompanyRow {
  id: string;
  name: string;
  slug: string | null;
  status: CompanyStatus;
  logoKey: string | null;
  brandColor: string | null;
  signInDomains: string[] | null;
}

const ROOT_PREFIXES = new Set(["www", "auth"]);

/** The configured domain, lowercased, or null in single-address mode. */
export function rosterDomain(env: Pick<Bindings, "ROSTER_DOMAIN">): string | null {
  const d = trimChar(env.ROSTER_DOMAIN?.trim().toLowerCase() ?? "", ".");
  return d ? d : null;
}

export const multiCompany = (env: Pick<Bindings, "ROSTER_DOMAIN">): boolean => rosterDomain(env) !== null;

/** Reads the address part of a host: root, a company slug, or "other" (not under the domain). Pure. */
export function parseHost(host: string, domain: string): { kind: "root" } | { kind: "company"; slug: string } | { kind: "other" } {
  const h = host.toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (h === domain) return { kind: "root" };
  if (!h.endsWith(`.${domain}`)) return { kind: "other" };
  const sub = h.slice(0, -domain.length - 1);
  if (sub.includes(".")) return { kind: "other" };
  if (ROOT_PREFIXES.has(sub)) return { kind: "root" };
  return { kind: "company", slug: sub };
}

const brandColumns = {
  id: schema.orgs.id,
  name: schema.orgs.name,
  slug: schema.orgs.slug,
  status: schema.orgs.status,
  logoKey: schema.orgs.logoKey,
  brandColor: schema.orgs.brandColor,
  signInDomains: schema.orgs.signInDomains,
};

export async function companyBySlug(DB: D1Database, slug: string): Promise<CompanyRow | null> {
  return (await db(DB).select(brandColumns).from(schema.orgs).where(eq(schema.orgs.slug, slug.toLowerCase())).get()) ?? null;
}

export async function companyById(DB: D1Database, id: string): Promise<CompanyRow | null> {
  return (await db(DB).select(brandColumns).from(schema.orgs).where(eq(schema.orgs.id, id)).get()) ?? null;
}

const ADDRESS_KEY = "roster.address";

/** The company this request's address belongs to. Looked up once per request. */
export async function addressOf(c: Context<AppEnv>): Promise<Address> {
  const domain = rosterDomain(c.env);
  if (!domain) return { mode: "single" };
  const cached = (c as unknown as { [ADDRESS_KEY]?: Address })[ADDRESS_KEY];
  if (cached) return cached;
  const host = c.req.header("host") ?? new URL(c.req.url).host;
  const parsed = parseHost(host, domain);
  let out: Address;
  if (parsed.kind !== "company") out = { mode: "root" };
  else {
    const org = await companyBySlug(c.env.DB, parsed.slug);
    out = org ? { mode: "company", org } : { mode: "unknown", slug: parsed.slug };
  }
  (c as unknown as { [ADDRESS_KEY]?: Address })[ADDRESS_KEY] = out;
  return out;
}

/** The root address in multi-company mode, e.g. https://rosterapp.com. */
export function rootUrl(env: Pick<Bindings, "ROSTER_DOMAIN" | "API_URL">): string {
  const domain = rosterDomain(env);
  return domain ? `https://${domain}` : env.API_URL;
}

/** Where a company's app lives: its own address in multi-company mode, else APP_URL. */
export function companyUrl(env: Pick<Bindings, "ROSTER_DOMAIN" | "APP_URL">, slug: string | null): string {
  const domain = rosterDomain(env);
  return domain && slug ? `https://${slug}.${domain}` : env.APP_URL;
}

/** The app address for redirects answered from this request: the company's own address when on one. */
export async function appUrlFor(c: Context<AppEnv>): Promise<string> {
  const a = await addressOf(c);
  return a.mode === "company" ? companyUrl(c.env, a.org.slug) : a.mode === "single" ? c.env.APP_URL : rootUrl(c.env);
}

/**
 * OAuth state that also says which company address started it, so Google's one fixed redirect
 * address (the root) can send the answer back there. Single mode: a plain random state.
 */
export async function oauthState(c: Context<AppEnv>, random: string): Promise<string> {
  const a = await addressOf(c);
  return a.mode === "company" && a.org.slug ? `${a.org.slug}.${random}` : random;
}

/** The company address an OAuth state points back to, if any. */
export function slugInState(state: string | undefined): string | null {
  const m = state?.match(/^([a-z0-9-]+)\.[A-Za-z0-9_-]+$/);
  return m ? m[1]! : null;
}

/** Public logo address, the same on every address of the site (GET /auth/company/logo); `v` changes with the logo. */
export const logoUrl = (org: Pick<CompanyRow, "logoKey" | "slug">): string | null =>
  org.logoKey && org.slug ? `/auth/company/logo?c=${encodeURIComponent(org.slug)}&v=${encodeURIComponent(org.logoKey)}` : null;

export function brandOf(org: CompanyRow): CompanyBrand {
  return { id: org.id, name: org.name, slug: org.slug, logoUrl: logoUrl(org), brandColor: org.brandColor };
}

/**
 * Middleware for Google callbacks that need the signed-in person (Settings > Email, Gmail for
 * Task rules): Google answers on the root, so send the answer on to the company address named in
 * the state, where the session and the PKCE verifier cookie are. Single mode: does nothing.
 */
export const bounceToCompany: MiddlewareHandler<AppEnv> = async (c, next) => {
  const a = await addressOf(c);
  const slug = a.mode === "root" ? slugInState(c.req.query("state")) : null;
  if (!slug) return next();
  const url = new URL(c.req.url);
  return c.redirect(`${companyUrl(c.env, slug)}${url.pathname}${url.search}`);
};
