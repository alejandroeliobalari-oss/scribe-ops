/**
 * Creating a company (docs/adr/0067). The one way a company comes to exist: sign-up (M4) calls
 * it, and so does the first sign-in of FIRST_ADMIN_EMAIL on a single-address site.
 */
import { eq } from "drizzle-orm";
import { normalizeDomains, slugProblem, type SlugProblem } from "@scribe-ops/shared";
import { db, newId, schema } from "../db/client";
import { emailOnRoster } from "./email";

export interface NewCompany {
  name: string;
  slug: string;
  owner: { email: string; name: string; googleSub: string | null };
  /** The first person's built-in role. Sign-up uses the top one; the FIRST_ADMIN_EMAIL bootstrap keeps senior_chief as before. */
  ownerRole?: "account_manager" | "senior_chief";
  signInDomains?: string[] | null;
  /** IANA zone; left out = the column's default. */
  timezone?: string;
  /** Sign-up: start the setup checklist, and open the first person on Today, where it is (docs/adr/0072). */
  setup?: boolean;
}

export type CreateCompanyResult =
  | { ok: true; orgId: string; userId: string; slug: string }
  | { ok: false; reason: SlugProblem | "taken" | "name" | "email_taken" };

export async function createCompany(DB: D1Database, input: NewCompany): Promise<CreateCompanyResult> {
  const name = input.name.trim();
  if (!name || name.length > 120) return { ok: false, reason: "name" };
  const slug = input.slug.trim().toLowerCase();
  const problem = slugProblem(slug);
  if (problem) return { ok: false, reason: problem };
  const d = db(DB);
  if (await d.select({ id: schema.orgs.id }).from(schema.orgs).where(eq(schema.orgs.slug, slug)).get()) return { ok: false, reason: "taken" };
  // One email, one company (docs/adr/0067): the first person must be new to Roster.
  if (await emailOnRoster(d, input.owner.email)) return { ok: false, reason: "email_taken" };
  const orgId = newId("org");
  const userId = newId("usr");
  const domains = input.signInDomains ? normalizeDomains(input.signInDomains) : null;
  try {
    await d.batch([
      d.insert(schema.orgs).values({ id: orgId, name, slug, status: "active", signInDomains: domains?.length ? domains : null, ...(input.timezone ? { timezone: input.timezone } : {}) }),
      d.insert(schema.users).values({ id: userId, orgId, email: input.owner.email.toLowerCase(), name: input.owner.name, role: input.ownerRole ?? "account_manager", googleSub: input.owner.googleSub, startPage: input.setup ? "today" : null }),
      d.update(schema.orgs).set({ createdByUserId: userId }).where(eq(schema.orgs.id, orgId)),
      ...(input.setup ? [d.insert(schema.companySetup).values({ orgId })] : []),
    ]);
  } catch (e) {
    // Two sign-ups racing for one address: the unique index decides.
    if (String(e).includes("UNIQUE") && String(e).includes("slug")) return { ok: false, reason: "taken" };
    if (String(e).includes("UNIQUE") && String(e).includes("email")) return { ok: false, reason: "email_taken" };
    throw e;
  }
  return { ok: true, orgId, userId, slug };
}

/** An unused address from a wish: the wish itself, else wish-2, wish-3, … */
export async function freeSlug(DB: D1Database, wish: string): Promise<string> {
  const d = db(DB);
  for (let i = 1; i < 50; i++) {
    const s = i === 1 ? wish : `${wish.slice(0, 36)}-${i}`;
    if (!(await d.select({ id: schema.orgs.id }).from(schema.orgs).where(eq(schema.orgs.slug, s)).get())) return s;
  }
  return `${wish.slice(0, 30)}-${Date.now().toString(36)}`;
}
