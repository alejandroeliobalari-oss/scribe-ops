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
 * single = one address for everything (today's live site, local dev): company is null, unless the
 * site has just one company and it has a logo.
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

// ---------------------------------------------------------------------------
// Settings > Company (multi-company M6, docs/adr/0073)

/** Letters in a logo's base64 (about 110 KB of image); the browser resizes to fit. */
export const LOGO_MAX_CHARS = 150_000;
/** The box a logo is resized into: twice its largest size on screen, so it stays sharp. */
export const LOGO_BOX = { width: 480, height: 160 } as const;

/** A PNG or JPEG only: every email program shows those, and neither can carry a script. */
export const LogoInput = z.object({
  dataUrl: z
    .string()
    .max(LOGO_MAX_CHARS + 30, "That picture is too big.")
    .regex(/^data:image\/(png;base64,iVBORw0KGgo|jpeg;base64,\/9j\/)[A-Za-z0-9+/]*=*$/, "Use a PNG or JPEG picture."),
});
export type LogoInput = z.infer<typeof LogoInput>;

// Names go in email headers and signs: one line, no control characters.
const oneLineName = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use at most ${max} characters.`)
    // eslint-disable-next-line no-control-regex
    .regex(/^[^\x00-\x1f\x7f<>]*$/, "Leave out line breaks and < >.");

export const CompanyDetailsInput = z.object({
  name: oneLineName(120).min(1, "Enter your company's name."),
  /** The name automatic emails come from; empty = the connected Gmail account's own name. */
  senderName: oneLineName(80).nullable(),
});
export type CompanyDetailsInput = z.infer<typeof CompanyDetailsInput>;

const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
export const isEmailDomain = (d: string): boolean => DOMAIN.test(d);

export const SignInRuleInput = z.object({
  /** Email domains staff may sign in with; empty = any. */
  domains: z
    .array(z.string().max(254))
    .max(20, "Twenty domains is the most.")
    .transform((d) => normalizeDomains(d))
    .refine((d) => d.every(isEmailDomain), "Enter domains like yourcompany.com."),
  /** Save even though some people could no longer sign in. */
  confirm: z.boolean().optional(),
});
export type SignInRuleInput = z.infer<typeof SignInRuleInput>;

/** PUT /api/company/sign-in-rule answers this with 409 locks_out until it is confirmed. */
export interface SignInRuleLockout {
  error: "locks_out";
  message: string;
  count: number;
  /** The first few names. */
  names: string[];
}

/** Which number a company's texts or WhatsApp messages use. */
export const CompanyNumber = z.object({
  /** own = only this company's; shared = Roster's number, used by several companies; none = not set up. */
  kind: z.enum(["own", "shared", "none"]),
  number: z.string().nullable(),
  /** The company switched it on in Settings > Notifications and texts. */
  on: z.boolean(),
});
export type CompanyNumber = z.infer<typeof CompanyNumber>;

/** GET /api/company */
export const CompanySettings = z.object({
  name: z.string(),
  senderName: z.string().nullable(),
  /** The company's web address, or null on a site with one address for everything. */
  address: z.string().nullable(),
  logoUrl: z.string().nullable(),
  signInDomains: z.array(z.string()),
  /** The Gmail account emails go out from; null when none is connected. */
  gmail: z.string().nullable(),
  sms: CompanyNumber,
  whatsapp: CompanyNumber,
});
export type CompanySettings = z.infer<typeof CompanySettings>;

const e164 = z.string().trim().regex(/^\+[1-9]\d{7,14}$/, "Write the number like +15551234567.");
/** A company's own numbers, assigned by Roster staff (owner console, M5). null = use the shared one. */
export const CompanyNumbersInput = z
  .object({
    smsNumber: e164.nullable(),
    /** Meta's phone number id (digits), from the WhatsApp Business account. */
    whatsappPhoneNumberId: z.string().trim().regex(/^\d{5,30}$/, "The phone number id is digits only.").nullable(),
    whatsappNumber: e164.nullable(),
  })
  .refine((n) => (n.whatsappPhoneNumberId === null) === (n.whatsappNumber === null), { message: "WhatsApp needs both the number and its phone number id.", path: ["whatsappPhoneNumberId"] });
export type CompanyNumbersInput = z.infer<typeof CompanyNumbersInput>;
