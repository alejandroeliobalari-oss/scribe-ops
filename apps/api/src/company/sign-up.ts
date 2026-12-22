/**
 * "Start Roster for your team" (multi-company M4, docs/adr/0072). Mounted at /auth/signup, on the
 * shared address (or the only address of a single-address site), never on a company's own:
 *   GET  /            who is signing up (the Google account), and the domain addresses sit under
 *   GET  /address     ?slug= whether a company address is free, checked as it's typed
 *   POST /code        { code } whether an invite code works, without using it
 *   POST /            { code, name, slug, timezone } makes the company and signs its first manager in
 *   POST /cancel      forget the Google account (use another one)
 *   POST /dev         { email } local only: stands in for Google, like /auth/dev-login
 * Google sign-in with ?for=start (auth/routes.ts) leaves a ticket cookie holding the verified
 * account; everything here but GET / needs it, so addresses and codes can't be probed anonymously.
 */
import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { SLUG_PROBLEM_TEXT, SignUpInput, slugProblem, INVITE_REASON_TEXT, type AddressCheck, type SignUpState } from "@scribe-ops/shared";
import { recordActivity } from "../activity/record";
import { createSession } from "../auth/session";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";
import { checkInviteCode, withInviteCode } from "../owner/invite-codes";
import { addressOf, companyUrl, multiCompany, rosterDomain, rootUrl } from "./address";
import { createHandoff, createPick, readPick, usePick } from "./handoff";
import { createCompany, freeSlug } from "./service";

/** Set on the way to Google: this sign-in is for starting a company. */
export const SIGN_UP_FOR_COOKIE = "so_oauth_for";
/** The verified Google account of someone filling in the form. */
export const SIGN_UP_TICKET_COOKIE = "so_signup";

type C = Context<AppEnv>;
const ticketOf = (c: C) => getCookie(c, SIGN_UP_TICKET_COOKIE);
const whoIs = (c: C) => readPick(c.env.DB, ticketOf(c), Date.now(), "signup");
const signedOut = (c: C) => c.json({ error: "expired", message: "That took too long. Continue with Google again." }, 401);
const isTaken = async (c: C, slug: string) => !!(await db(c.env.DB).select({ id: schema.orgs.id }).from(schema.orgs).where(eq(schema.orgs.slug, slug)).get());

export const signUpRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const a = await addressOf(c);
    const domain = rosterDomain(c.env);
    if (a.mode === "company" || a.mode === "unknown") return c.json({ who: null, domain, goTo: `${rootUrl(c.env)}/start` } satisfies SignUpState);
    const who = await whoIs(c);
    return c.json({ who: who && { email: who.email, name: who.name }, domain } satisfies SignUpState);
  })
  .get("/address", async (c) => {
    if (!(await whoIs(c))) return signedOut(c);
    const slug = (c.req.query("slug") ?? "").trim().toLowerCase();
    const problem = slugProblem(slug);
    if (problem) return c.json({ ok: false, message: SLUG_PROBLEM_TEXT[problem] } satisfies AddressCheck);
    if (await isTaken(c, slug)) return c.json({ ok: false, message: "Another company has that address.", suggestion: await freeSlug(c.env.DB, slug) } satisfies AddressCheck);
    return c.json({ ok: true } satisfies AddressCheck);
  })
  .post("/code", async (c) => {
    const who = await whoIs(c);
    if (!who) return signedOut(c);
    const { code } = z.object({ code: z.string().max(60) }).parse(await c.req.json());
    const res = await checkInviteCode(c.env.DB, code, who.email);
    return c.json(res.ok ? { ok: true } : { ok: false, message: INVITE_REASON_TEXT[res.reason] });
  })
  .post("/", async (c) => {
    const a = await addressOf(c);
    if (a.mode === "company" || a.mode === "unknown") return c.json({ error: "not_found" }, 404);
    const who = await whoIs(c);
    if (!who) return signedOut(c);
    const input = SignUpInput.parse(await c.req.json());
    const made = await withInviteCode(c.env.DB, input.code, { email: who.email, companyName: input.name }, () =>
      createCompany(c.env.DB, { name: input.name, slug: input.slug, timezone: input.timezone, owner: who, setup: true }),
    );
    if (!made.ok) {
      const r = made.reason;
      if (r.startsWith("invite_")) return c.json({ error: r, field: "code", message: INVITE_REASON_TEXT[r.slice(7) as keyof typeof INVITE_REASON_TEXT] }, 409);
      if (r === "name") return c.json({ error: r, field: "name", message: "Enter your company's name." }, 400);
      const message = r === "taken" ? "Another company has that address." : SLUG_PROBLEM_TEXT[r as keyof typeof SLUG_PROBLEM_TEXT];
      return c.json({ error: r, field: "slug", message }, 409);
    }
    // One ticket, one company.
    await usePick(c.env.DB, ticketOf(c)!);
    deleteCookie(c, SIGN_UP_TICKET_COOKIE, { path: "/" });
    c.executionCtx.waitUntil(
      recordActivity(c.env, { orgId: made.orgId, actor: { type: "admin", userId: made.userId, name: who.name }, action: "company.create", entityType: "settings", entityId: null, subject: input.name, summary: "Started the company in Roster" }),
    );
    if (a.mode === "root") {
      const code = await createHandoff(c.env.DB, { userId: made.userId, orgId: made.orgId, next: "today" });
      return c.json({ to: `${companyUrl(c.env, made.slug)}/auth/handoff?code=${encodeURIComponent(code)}` });
    }
    await createSession(c, made.userId);
    return c.json({ to: `${c.env.APP_URL}/today` });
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
