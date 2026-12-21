/**
 * Companies (multi-company M1, docs/adr/0067). Every company has an address, `<slug>.<domain>`.
 * The slug rules live here so sign-up (M4) can check an address as it's typed.
 */
import { z } from "zod";

/** Addresses Roster keeps for itself: the root, sign-in, the owner console and common names. */
export const RESERVED_SLUGS = [
  "www", "auth", "api", "app", "admin", "owner", "roster", "mail", "email", "help", "support", "status",
  "staging", "dev", "test", "docs", "blog", "login", "signin", "signup", "hq", "static", "assets", "cdn",
] as const;

export const SLUG_MIN = 3;
export const SLUG_MAX = 40;

export type SlugProblem = "too_short" | "too_long" | "characters" | "dashes" | "reserved";

/** Why a company address can't be used, or null when it can. Checks the shape only, not whether it's taken. */
export function slugProblem(slug: string): SlugProblem | null {
  if (slug.length < SLUG_MIN) return "too_short";
  if (slug.length > SLUG_MAX) return "too_long";
  if (!/^[a-z0-9-]+$/.test(slug)) return "characters";
  if (slug.startsWith("-") || slug.endsWith("-") || slug.includes("--")) return "dashes";
  if ((RESERVED_SLUGS as readonly string[]).includes(slug)) return "reserved";
  return null;
}

export const SLUG_PROBLEM_TEXT: Record<SlugProblem, string> = {
  too_short: `Use at least ${SLUG_MIN} characters.`,
  too_long: `Use at most ${SLUG_MAX} characters.`,
  characters: "Use lowercase letters, numbers and dashes only.",
  dashes: "Don't start or end with a dash, or use two in a row.",
  reserved: "That address is kept for Roster. Pick another.",
};

/** Drops `ch` from both ends of `s`, in one pass (no regex, so long runs stay fast). */
export function trimChar(s: string, ch: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && s[a] === ch) a++;
  while (b > a && s[b - 1] === ch) b--;
  return s.slice(a, b);
}

/** A first guess at an address from a company name: "St. Mary's Scribes" → "st-marys-scribes". */
export function slugFromName(name: string): string {
  const dashed = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-");
  const s = trimChar(trimChar(dashed, "-").slice(0, SLUG_MAX), "-");
  return s.length >= SLUG_MIN ? s : `${s || "team"}-roster`.slice(0, SLUG_MAX);
}

/** Email domains for a sign-in rule: lowercased, no "@", duplicates dropped. */
export function normalizeDomains(domains: readonly string[]): string[] {
  return [...new Set(domains.map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
}

/** Whether an email passes a company's sign-in rule. No rule (null or empty) lets any email through. */
export function emailMatchesDomains(email: string, domains: readonly string[] | null | undefined): boolean {
  if (!domains?.length) return true;
  const at = email.lastIndexOf("@");
  if (at < 0) return false;
  const domain = email.slice(at + 1).toLowerCase();
  return domains.some((d) => domain === d.toLowerCase());
}

export const CompanyStatus = z.enum(["active", "suspended", "closed"]);
export type CompanyStatus = z.infer<typeof CompanyStatus>;

/** What the app shows about a company: in /api/me, and on its sign-in page. */
export const CompanyBrand = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string().nullable(),
  /** Same-address URL of the logo, or null for the Roster wordmark. */
  logoUrl: z.string().nullable(),
  brandColor: z.string().nullable(),
});
export type CompanyBrand = z.infer<typeof CompanyBrand>;

/**
 * GET /auth/company: which company this address belongs to, for the sign-in page.
 * single = one address for everything (today's live site, local dev): company is null.
 * root = the shared address of a multi-company site: sign-in finds the person's companies.
 * company = a company's own address. unknown = no company has this address.
 */
export const AddressInfo = z.object({
  mode: z.enum(["single", "root", "company", "unknown"]),
  company: CompanyBrand.nullable(),
  /** Set when the company is suspended or closed: sign-in is refused with a notice. */
  status: CompanyStatus.optional(),
});
export type AddressInfo = z.infer<typeof AddressInfo>;

/** GET /auth/pick: the companies one Google account may enter, to choose from. */
export const CompanyChoice = z.object({ slug: z.string(), name: z.string(), logoUrl: z.string().nullable() });
export type CompanyChoice = z.infer<typeof CompanyChoice>;
export const PickCompanyInput = z.object({ slug: z.string().min(1).max(SLUG_MAX) });
