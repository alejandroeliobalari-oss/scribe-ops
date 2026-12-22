/**
 * "Start Roster for your team" (multi-company M4, docs/adr/0072). Mounted at /auth/signup, on the
 * shared address (or the only address of a single-address site), never on a company's own:
 *   GET  /            who is signing up (the Google account), and the domain addresses sit under
 *   GET  /address     ?slug= whether a company address is free, checked as it's typed
 *   POST /            { name, slug, timezone } makes the company and signs its first manager in
 *   POST /cancel      forget the Google account (use another one)
 *   POST /dev         { email } local only: stands in for Google, like /auth/dev-login
 * Google sign-in with ?for=start (auth/routes.ts) leaves a ticket cookie holding the verified
 * account; everything here but GET / needs it, so addresses can't be probed anonymously.
 * Open to anyone with a verified Google email (Ale, 2026-12-22), one company per email. Guards:
 * limits per network and per account (ops/rate-limit.ts), and a ticket that works once.
 */
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { SLUG_PROBLEM_TEXT, SignUpInput, slugProblem, type AddressCheck, type SignUpState } from "@scribe-ops/shared";
import { recordActivity } from "../activity/record";
import { createSession } from "../auth/session";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";
import { SIGN_UP_PER_ACCOUNT, SIGN_UP_PER_IP, clientIp, hit } from "../ops/rate-limit";
import { addressOf, companyUrl, multiCompany, rosterDomain, rootUrl } from "./address";
import { createHandoff, createPick, readPick, returnPick, usePick } from "./handoff";
import { createCompany, freeSlug, type CreateCompanyResult } from "./service";

/** Set on the way to Google: this sign-in is for starting a company. */
export const SIGN_UP_FOR_COOKIE = "so_oauth_for";
/** The verified Google account of someone filling in the form. */
export const SIGN_UP_TICKET_COOKIE = "so_signup";

type C = Context<AppEnv>;
const ticketOf = (c: C) => getCookie(c, SIGN_UP_TICKET_COOKIE);
const whoIs = (c: C) => readPick(c.env.DB, ticketOf(c), Date.now(), "signup");
const signedOut = (c: C) => c.json({ error: "expired", message: "That took too long. Continue with Google again." }, 401);
const TAKEN = "Another company has that address.";
const IN_COMPANY = "This email is already in a company on Roster. Sign in, or use another Google account.";

/**
 * Whether an email is someone's in any company: an email belongs to one company only (Ale,
 * 2026-12-22). Every company at once on purpose, and only ever answered to the email's own
 * verified owner, without saying which company.
 */
async function inAnyCompany(DB: D1Database, email: string): Promise<boolean> {
  const d = db(DB);
  const [user, scribe] = await Promise.all([
    d.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).limit(1).get(),
    d.select({ id: schema.scribes.id }).from(schema.scribes).where(eq(schema.scribes.workEmail, email)).limit(1).get(),
  ]);
  return !!(user || scribe);
}
const isTaken = async (c: C, slug: string) => !!(await db(c.env.DB).select({ id: schema.orgs.id }).from(schema.orgs).where(eq(schema.orgs.slug, slug)).get());

export const signUpRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const a = await addressOf(c);
    const domain = rosterDomain(c.env);
    if (a.mode === "company" || a.mode === "unknown") return c.json({ who: null, domain, goTo: `${rootUrl(c.env)}/start` } satisfies SignUpState);
    const who = await whoIs(c);
    const inCompany = !!who && (await inAnyCompany(c.env.DB, who.email));
    return c.json({ who: who && { email: who.email, name: who.name }, domain, ...(inCompany ? { inCompany } : {}) } satisfies SignUpState);
  })
  .get("/address", async (c) => {
    if (!(await whoIs(c))) return signedOut(c);
    const slug = (c.req.query("slug") ?? "").trim().toLowerCase();
    const problem = slugProblem(slug);
    if (problem) return c.json({ ok: false, message: SLUG_PROBLEM_TEXT[problem] } satisfies AddressCheck);
    if (await isTaken(c, slug)) return c.json({ ok: false, message: TAKEN, suggestion: await freeSlug(c.env.DB, slug) } satisfies AddressCheck);
    return c.json({ ok: true } satisfies AddressCheck);
  })
  .post("/", async (c) => {
    const a = await addressOf(c);
    if (a.mode === "company" || a.mode === "unknown") return c.json({ error: "not_found" }, 404);
    const who = await whoIs(c);
    if (!who) return signedOut(c);
    const input = SignUpInput.parse(await c.req.json());
    if (await inAnyCompany(c.env.DB, who.email)) return c.json({ error: "in_company", message: IN_COMPANY }, 409);
    if (!(await hit(c.env.DB, SIGN_UP_PER_ACCOUNT, who.email)).ok) return c.json({ error: "rate_limited", message: "Too many tries. Wait an hour, then try again." }, 429);
    const problem = slugProblem(input.slug);
    if (problem) return c.json({ error: problem, field: "slug", message: SLUG_PROBLEM_TEXT[problem] }, 409);
    if (await isTaken(c, input.slug)) return c.json({ error: "taken", field: "slug", message: TAKEN }, 409);
    // Counted last, so fixing the form doesn't use up what an office sharing one network may start.
    // Cloudflare always says which network; a development machine, where tests start many, isn't counted.
    const network = clientIp(c.req.raw);
    if (!["local", "127.0.0.1", "::1"].includes(network) && !(await hit(c.env.DB, SIGN_UP_PER_IP, network)).ok) {
      return c.json({ error: "rate_limited", message: "Several companies were just started from this network. Wait an hour, then try again." }, 429);
    }
    // One ticket, one company: a second press at the same moment finds it used.
    const ticket = ticketOf(c)!;
    if (!(await usePick(c.env.DB, ticket))) return signedOut(c);
    let made: CreateCompanyResult;
    try {
      made = await createCompany(c.env.DB, { name: input.name, slug: input.slug, timezone: input.timezone, owner: who, setup: true });
    } catch (e) {
      await returnPick(c.env.DB, ticket);
      throw e;
    }
    if (!made.ok) {
      await returnPick(c.env.DB, ticket);
      if (made.reason === "name") return c.json({ error: made.reason, field: "name", message: "Enter your company's name." }, 400);
      return c.json({ error: made.reason, field: "slug", message: made.reason === "taken" ? TAKEN : SLUG_PROBLEM_TEXT[made.reason] }, 409);
    }
    const { orgId, userId, slug } = made;
    deleteCookie(c, SIGN_UP_TICKET_COOKIE, { path: "/" });
    c.executionCtx.waitUntil(
      recordActivity(c.env, { orgId, actor: { type: "admin", userId, name: who.name }, action: "company.create", entityType: "settings", entityId: null, subject: input.name, summary: "Started the company in Roster" }),
    );
    if (a.mode === "root") {
      const code = await createHandoff(c.env.DB, { userId, orgId, next: "today" });
      return c.json({ to: `${companyUrl(c.env, slug)}/auth/handoff?code=${encodeURIComponent(code)}` });
    }
    await createSession(c, userId);
    // The page is already on the one address.
    return c.json({ to: "/today" });
  })
  .post("/cancel", async (c) => {
    const ticket = ticketOf(c);
    if (ticket) await usePick(c.env.DB, ticket);
    deleteCookie(c, SIGN_UP_TICKET_COOKIE, { path: "/" });
    return c.json({ ok: true });
  })
  .post("/dev", async (c) => {
    if (c.env.DEV_LOGIN !== "1") return c.json({ error: "not_found" }, 404);
    const { email } = z.object({ email: z.string().email() }).parse(await c.req.json());
    const ticket = await createPick(c.env.DB, { email: email.toLowerCase(), name: email.split("@")[0]!, googleSub: null }, Date.now(), "signup");
    setCookie(c, SIGN_UP_TICKET_COOKIE, ticket, { httpOnly: true, secure: multiCompany(c.env), sameSite: "Lax", path: "/", maxAge: 3600 });
    return c.json({ ok: true });
  });
