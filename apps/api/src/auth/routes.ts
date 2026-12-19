import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { Google, generateState, generateCodeVerifier, decodeIdToken } from "arctic";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { EmailLinkInput, MANAGER_ROLES, RedeemLinkInput } from "@scribe-ops/shared";
import { hit } from "../ops/rate-limit";
import { redeemSignInLink, sendSignInLink } from "../provider-portal/service";
import { z } from "zod";
import { db, newId, schema } from "../db/client";
import type { AppEnv } from "../env";
import { decideAdmission } from "./admission";
import { createSession, destroySession } from "./session";
import { recordActivity } from "../activity/record";

const STATE_COOKIE = "so_oauth_state";
const VERIFIER_COOKIE = "so_oauth_verifier";

function google(c: Context<AppEnv>) {
  return new Google(c.env.GOOGLE_CLIENT_ID, c.env.GOOGLE_CLIENT_SECRET, `${c.env.API_URL}/auth/google/callback`);
}

interface Identity {
  email: string;
  name: string;
  emailVerified: boolean;
  googleSub: string | null;
}

/** Applies the admission rules and returns the user id to start a session for. */
async function admit(c: Context<AppEnv>, who: Identity) {
  const d = db(c.env.DB);
  const email = who.email.toLowerCase();
  const existing = await d.select().from(schema.users).where(eq(schema.users.email, email)).get();
  const anyAdmin = await d.select({ id: schema.users.id }).from(schema.users).where(and(inArray(schema.users.role, [...MANAGER_ROLES]), isNull(schema.users.removedAt))).get();
  const scribe = await d
    .select()
    .from(schema.scribes)
    .where(and(eq(schema.scribes.workEmail, email), isNull(schema.scribes.userId)))
    .get();

  const decision = decideAdmission({
    email,
    emailVerified: who.emailVerified,
    firstAdminEmail: c.env.FIRST_ADMIN_EMAIL,
    existingUser: !!existing,
    // A Client login whose Client was deleted counts as removed (docs/adr/0036).
    removedUser: !!existing?.removedAt || (existing?.role === "client" && !existing.clientId),
    anyAdminExists: !!anyAdmin,
    invitedScribe: !!scribe && scribe.active,
  });
  if (!decision.ok) return decision;

  if (decision.action === "existing" && existing) {
    // A manager invited from Settings > Team signs in for the first time: remember their Google account.
    if (!existing.googleSub && who.googleSub) {
      await d.update(schema.users).set({ googleSub: who.googleSub }).where(eq(schema.users.id, existing.id));
    }
    return { ok: true as const, userId: existing.id };
  }

  if (decision.action === "bootstrap_admin") {
    const orgId = newId("org");
    const userId = newId("usr");
    await d.batch([
      d.insert(schema.orgs).values({ id: orgId, name: "My scribe team" }),
      d.insert(schema.users).values({ id: userId, orgId, email, name: who.name, role: "senior_chief", googleSub: who.googleSub }),
    ]);
    return { ok: true as const, userId };
  }

  // link_scribe
  const userId = newId("usr");
  await d.batch([
    d.insert(schema.users).values({
      id: userId,
      orgId: scribe!.orgId,
      email,
      name: scribe!.name,
      role: "scribe",
      googleSub: who.googleSub,
    }),
    d.update(schema.scribes).set({ userId }).where(eq(schema.scribes.id, scribe!.id)),
  ]);
  return { ok: true as const, userId };
}
import { askForGmailOnSignIn } from "../task-rules/inbox";

export const authRoutes = new Hono<AppEnv>()
  .get("/google/login", (c) => {
    const state = generateState();
    const verifier = generateCodeVerifier();
    const url = google(c).createAuthorizationURL(state, verifier, ["openid", "profile", "email"]);
    // Always show the account chooser: browsers are often signed in to several Google accounts.
    url.searchParams.set("prompt", "select_account");
    const opts = { httpOnly: true, secure: c.env.API_URL.startsWith("https"), sameSite: "Lax" as const, path: "/", maxAge: 600 };
    setCookie(c, STATE_COOKIE, state, opts);
    setCookie(c, VERIFIER_COOKIE, verifier, opts);
    return c.redirect(url.toString());
  })
  .get("/google/callback", async (c) => {
    const { code, state } = c.req.query();
    const expected = getCookie(c, STATE_COOKIE);
    const verifier = getCookie(c, VERIFIER_COOKIE);
    deleteCookie(c, STATE_COOKIE, { path: "/" });
    deleteCookie(c, VERIFIER_COOKIE, { path: "/" });
    if (!code || !state || !verifier || state !== expected) return c.redirect(`${c.env.APP_URL}/login?error=state`);

    const tokens = await google(c).validateAuthorizationCode(code, verifier);
    const claims = decodeIdToken(tokens.idToken()) as Record<string, unknown>;
    const result = await admit(c, {
      email: String(claims.email ?? ""),
      name: String(claims.name ?? claims.email ?? ""),
      emailVerified: claims.email_verified === true,
      googleSub: typeof claims.sub === "string" ? claims.sub : null,
    });
    // PUB1: say which Google account was tried, so a person on the wrong account can tell.
    if (!result.ok) return c.redirect(`${c.env.APP_URL}/login?error=${result.reason}&tried=${encodeURIComponent(String(claims.email ?? "").slice(0, 200))}`);
    await createSession(c, result.userId);
    c.executionCtx.waitUntil(logSignIn(c, result.userId));
    // A manager's first sign-in also connects their Gmail for Task rules (docs/adr/0037), once.
    const u = await db(c.env.DB).select({ orgId: schema.users.orgId, role: schema.users.role }).from(schema.users).where(eq(schema.users.id, result.userId)).get();
    if (u && (await askForGmailOnSignIn(c.env, u.orgId, result.userId, u.role))) return c.redirect(`${c.env.API_URL}/api/task-rules/google/connect?from=signin`);
    return c.redirect(c.env.APP_URL);
  })
  /** Local development only: sign in as an email without Google. Disabled unless DEV_LOGIN=1. */
  .post("/dev-login", async (c) => {
    if (c.env.DEV_LOGIN !== "1") return c.json({ error: "not_found" }, 404);
    const { email } = z.object({ email: z.string().email() }).parse(await c.req.json());
    const result = await admit(c, {
      email,
      name: email.split("@")[0] ?? email,
      emailVerified: true,
      googleSub: null,
    });
    if (!result.ok) return c.json({ error: result.reason }, 403);
    const token = await createSession(c, result.userId);
    c.executionCtx.waitUntil(logSignIn(c, result.userId));
    return c.json({ ok: true, token });
  })
  /**
   * Email sign-in link (docs/adr/0051), for Provider logins. Always answers ok, whether or not the
   * email is known. The link opens /sign-in/link#token in the app, which posts the token here, so a
   * mail scanner that opens links can't use it up.
   */
  .post("/email-link", async (c) => {
    const parsed = EmailLinkInput.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "invalid", message: "Enter your work email." }, 400);
    // A second, per-address limit: the IP limit alone would let many machines flood one inbox.
    const perEmail = await hit(c.env.DB, { bucket: "email-link-to", max: 3, windowSeconds: 600 }, parsed.data.email).catch(() => ({ ok: true }));
    if (perEmail.ok) c.executionCtx.waitUntil(sendSignInLink(c.env, parsed.data.email).catch((e) => console.error("sign-in link failed", e)));
    return c.json({ ok: true });
  })
  .post("/email-link/redeem", async (c) => {
    const parsed = RedeemLinkInput.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "expired", message: "This sign-in link has expired or was already used." }, 400);
    const userId = await redeemSignInLink(db(c.env.DB), parsed.data.token);
    if (!userId) return c.json({ error: "expired", message: "This sign-in link has expired or was already used." }, 400);
    const token = await createSession(c, userId);
    c.executionCtx.waitUntil(logSignIn(c, userId));
    return c.json({ ok: true, token });
  })
  .post("/logout", async (c) => {
    await destroySession(c);
    return c.json({ ok: true });
  });

/** Sign-ins go in the Activity Log too. */
async function logSignIn(c: Context<AppEnv>, userId: string) {
  const u = await db(c.env.DB).select().from(schema.users).where(eq(schema.users.id, userId)).get();
  if (!u) return;
  await recordActivity(c.env, {
    orgId: u.orgId,
    actor: { type: u.role === "scribe" ? "scribe" : "admin", userId: u.id, name: u.name },
    action: "session.sign_in",
    entityType: "session",
    entityId: null,
    summary: "Signed in",
    subject: null,
  });
}
