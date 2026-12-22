import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { Google, generateState, generateCodeVerifier, decodeIdToken } from "arctic";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { EmailLinkInput, MANAGER_ROLES, PickCompanyInput, RedeemLinkInput, isOutsideLogin, slugFromName, type AddressInfo, type CompanyChoice } from "@scribe-ops/shared";
import { hit } from "../ops/rate-limit";
import { redeemSignInLink, sendSignInLink } from "../provider-portal/service";
import { z } from "zod";
import { db, newId, schema } from "../db/client";
import type { AppEnv } from "../env";
import { bestRefusal, decideAdmission, type AdmissionRefusal } from "./admission";
import { createSession, destroySession } from "./session";
import { recordActivity } from "../activity/record";
import { askForGmailOnSignIn } from "../task-rules/inbox";
import { addressOf, appUrlFor, brandOf, companyById, companyBySlug, companyUrl, logoUrl, multiCompany, oauthState, rootUrl, slugInState, type CompanyRow } from "../company/address";
import { createHandoff, createPick, readPick, redeemHandoff, usePick, type Identity } from "../company/handoff";
import { createCompany, freeSlug } from "../company/service";
import { SIGN_UP_TICKET_COOKIE, signUpRoutes } from "../company/sign-up";
import { readLogo } from "../company/settings";
import { createStaffSession, endStaffSession, isStaff, ownerUrl } from "../owner/staff";
import { SUPPORT_COOKIE, leaveSupport, startSupport } from "../owner/support";

const STATE_COOKIE = "so_oauth_state";
const VERIFIER_COOKIE = "so_oauth_verifier";
const PICK_COOKIE = "so_pick";
/** What a Google sign-in on the shared address is for, when not signing in: "owner" = the owner console (docs/adr/0071), "start" = starting a company (docs/adr/0072). */
const FOR_COOKIE = "so_oauth_for";

/** Google's redirect address is fixed (no wildcards), so in multi-company mode it is always the root. */
function google(c: Context<AppEnv>) {
  return new Google(c.env.GOOGLE_CLIENT_ID, c.env.GOOGLE_CLIENT_SECRET, `${multiCompany(c.env) ? rootUrl(c.env) : c.env.API_URL}/auth/google/callback`);
}

const cookieOpts = (c: Context<AppEnv>, maxAge: number) => ({ httpOnly: true, secure: c.env.API_URL.startsWith("https") || multiCompany(c.env), sameSite: "Lax" as const, path: "/", maxAge });

interface VerifiedIdentity extends Identity {
  emailVerified: boolean;
}

type Admitted = { ok: true; userId: string; orgId: string };
type AdmitResult = Admitted | { ok: false; reason: AdmissionRefusal } | { ok: "pick"; orgIds: string[] };

/** One company's answer for this email: its decision and the rows behind it. */
interface Entry {
  org: CompanyRow;
  decision: ReturnType<typeof decideAdmission>;
  existing?: typeof schema.users.$inferSelect;
  scribe?: typeof schema.scribes.$inferSelect;
}

/**
 * Applies the admission rules in every company this email belongs to (docs/adr/0067).
 * `onlyOrgId`: signing in on a company's own address admits only that company's person.
 */
async function admit(c: Context<AppEnv>, who: VerifiedIdentity, onlyOrgId: string | null): Promise<AdmitResult> {
  const d = db(c.env.DB);
  const email = who.email.toLowerCase();
  // Across companies on purpose (docs/adr/0067): sign-in must find every company this email
  // belongs to before it knows which one. Each company's rows are then judged on their own, and
  // `onlyOrgId` keeps sign-in on a company's address to that company. anyAdmin only decides the
  // very first company of a single-address site (FIRST_ADMIN_EMAIL).
  const [userRows, scribeRows, anyAdmin] = await Promise.all([
    d.select().from(schema.users).where(eq(schema.users.email, email)),
    d.select().from(schema.scribes).where(and(eq(schema.scribes.workEmail, email), isNull(schema.scribes.userId))),
    d.select({ id: schema.users.id }).from(schema.users).where(and(inArray(schema.users.role, [...MANAGER_ROLES]), isNull(schema.users.removedAt))).get(),
  ]);
  const orgIds = [...new Set([...userRows.map((u) => u.orgId), ...scribeRows.map((s) => s.orgId)])].filter((id) => !onlyOrgId || id === onlyOrgId);

  // The very first sign-in of a single-address site (dev, staging, today's live site) makes the company.
  if (!orgIds.length && !multiCompany(c.env)) {
    const first = decideAdmission({ email, emailVerified: who.emailVerified, firstAdminEmail: c.env.FIRST_ADMIN_EMAIL, existingUser: false, anyAdminExists: !!anyAdmin, invitedScribe: false });
    if (first.ok && first.action === "bootstrap_admin") {
      const name = "My scribe team";
      const made = await createCompany(c.env.DB, { name, slug: await freeSlug(c.env.DB, slugFromName(name)), owner: { email, name: who.name, googleSub: who.googleSub }, ownerRole: "senior_chief" });
      if (made.ok) return { ok: true, userId: made.userId, orgId: made.orgId };
    }
    return { ok: false, reason: first.ok ? "not_invited" : first.reason };
  }
  if (!who.emailVerified) return { ok: false, reason: "unverified" };

  const entries: Entry[] = [];
  for (const orgId of orgIds) {
    const org = await companyById(c.env.DB, orgId);
    if (!org) continue;
    const existing = userRows.find((u) => u.orgId === orgId);
    const scribe = scribeRows.find((s) => s.orgId === orgId && s.active);
    const decision = decideAdmission({
      email,
      emailVerified: who.emailVerified,
      firstAdminEmail: "",
      existingUser: !!existing,
      // A Client login whose Client was deleted counts as removed (docs/adr/0036).
      removedUser: !!existing?.removedAt || (existing?.role === "client" && !existing.clientId),
      anyAdminExists: true,
      invitedScribe: !!scribe,
      companyStatus: org.status,
      signInDomains: org.signInDomains,
      outsideLogin: !!existing && isOutsideLogin(existing.role),
    });
    entries.push({ org, decision, existing, scribe });
  }
  const ok = entries.filter((e) => e.decision.ok);
  if (!ok.length) return { ok: false, reason: bestRefusal(entries.map((e) => (e.decision.ok ? "not_invited" : e.decision.reason))) };
  if (ok.length > 1) return { ok: "pick", orgIds: ok.map((e) => e.org.id) };
  return { ok: true, orgId: ok[0]!.org.id, userId: await enter(c, ok[0]!, who) };
}

/** Lets an admitted person in: remembers their Google account, or links an invited Scribe. */
async function enter(c: Context<AppEnv>, e: Entry, who: Identity): Promise<string> {
  const d = db(c.env.DB);
  if (e.existing) {
    // A manager invited from Settings > Team signs in for the first time: remember their Google account.
    if (!e.existing.googleSub && who.googleSub) await d.update(schema.users).set({ googleSub: who.googleSub }).where(and(eq(schema.users.id, e.existing.id), eq(schema.users.orgId, e.org.id)));
    return e.existing.id;
  }
  const scribe = e.scribe!;
  const userId = newId("usr");
  await d.batch([
    d.insert(schema.users).values({ id: userId, orgId: scribe.orgId, email: who.email.toLowerCase(), name: scribe.name, role: "scribe", googleSub: who.googleSub }),
    d.update(schema.scribes).set({ userId }).where(eq(schema.scribes.id, scribe.id)),
  ]);
  return userId;
}

/** After admission: start the session here, or hand the person to their company's own address. */
async function finish(c: Context<AppEnv>, a: Admitted) {
  const u = await db(c.env.DB).select({ role: schema.users.role }).from(schema.users).where(and(eq(schema.users.id, a.userId), eq(schema.users.orgId, a.orgId))).get();
  // A manager's first sign-in also connects their Gmail for Task rules (docs/adr/0037), once.
  const gmail = !!u && (await askForGmailOnSignIn(c.env, a.orgId, a.userId, u.role));
  const address = await addressOf(c);
  if (address.mode === "root") {
    const org = await companyById(c.env.DB, a.orgId);
    const code = await createHandoff(c.env.DB, { userId: a.userId, orgId: a.orgId, next: gmail ? "gmail" : null });
    return c.redirect(`${companyUrl(c.env, org?.slug ?? null)}/auth/handoff?code=${encodeURIComponent(code)}`);
  }
  await createSession(c, a.userId);
  c.executionCtx.waitUntil(logSignIn(c, a.userId));
  const app = await appUrlFor(c);
  return c.redirect(gmail ? `${app}/api/task-rules/google/connect?from=signin` : app);
}

const refused = async (c: Context<AppEnv>, reason: string, tried: string) =>
  c.redirect(`${await appUrlFor(c)}/login?error=${reason}&tried=${encodeURIComponent(tried.slice(0, 200))}`);

/** One address and one company on the site: its logo shows on pages opened without signing in, once it has one. */
async function onlyBrand(DB: D1Database) {
  const orgs = await db(DB).select({ id: schema.orgs.id, logoKey: schema.orgs.logoKey }).from(schema.orgs).limit(2);
  const org = orgs.length === 1 && orgs[0]!.logoKey ? await companyById(DB, orgs[0]!.id) : null;
  return org && brandOf(org);
}

export const authRoutes = new Hono<AppEnv>()
  /** Starting a company (docs/adr/0072). */
  .route("/signup", signUpRoutes)
  /** Which company this address belongs to, for the sign-in page (docs/adr/0067). Public. */
  .get("/company", async (c) => {
    const a = await addressOf(c);
    const body: AddressInfo =
      a.mode === "company"
        ? { mode: "company", company: brandOf(a.org), ...(a.org.status !== "active" ? { status: a.org.status } : {}) }
        : { mode: a.mode, company: a.mode === "single" ? await onlyBrand(c.env.DB) : null };
    return c.json(body);
  })
  /**
   * A company's logo (Settings > Company, docs/adr/0073). Public, because emails and the sign-in
   * page show it; `c` names the company where the address doesn't.
   */
  .get("/company/logo", async (c) => {
    const a = await addressOf(c);
    const slug = c.req.query("c");
    const org = a.mode === "company" ? a.org : slug ? await companyBySlug(c.env.DB, slug) : null;
    const logo = org?.logoKey ? await readLogo(c.env, org.id) : null;
    if (!logo) return c.json({ error: "not_found" }, 404);
    return new Response(logo.bytes, { headers: { "content-type": logo.type, "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" } });
  })
  .get("/google/login", async (c) => {
    const a = await addressOf(c);
    if (a.mode === "unknown") return c.redirect("/login?error=unknown_company");
    // Starting a company (docs/adr/0072) or the owner console (docs/adr/0071): remembered over the trip to Google. Shared address only.
    const signInFor = c.req.query("for");
    if (signInFor === "start" && a.mode === "company") return c.redirect(`${rootUrl(c.env)}/start`);
    const state = await oauthState(c, generateState());
    const verifier = generateCodeVerifier();
    const url = google(c).createAuthorizationURL(state, verifier, ["openid", "profile", "email"]);
    // Always show the account chooser: browsers are often signed in to several Google accounts.
    url.searchParams.set("prompt", "select_account");
    setCookie(c, STATE_COOKIE, state, cookieOpts(c, 600));
    setCookie(c, VERIFIER_COOKIE, verifier, cookieOpts(c, 600));
    if ((signInFor === "start" || signInFor === "owner") && a.mode !== "company") setCookie(c, FOR_COOKIE, signInFor, cookieOpts(c, 600));
    else deleteCookie(c, FOR_COOKIE, { path: "/" });
    return c.redirect(url.toString());
  })
  .get("/google/callback", async (c) => {
    const { code, state } = c.req.query();
    // Multi-company: Google answers on the root; send the answer back to the company address
    // that started it, where its state and verifier cookies are. Only that address can finish it.
    const a = await addressOf(c);
    const back = a.mode === "root" ? slugInState(state) : null;
    if (back) return c.redirect(`${companyUrl(c.env, back)}/auth/google/callback?${new URL(c.req.url).searchParams}`);

    const expected = getCookie(c, STATE_COOKIE);
    const verifier = getCookie(c, VERIFIER_COOKIE);
    const signInFor = a.mode === "company" ? undefined : getCookie(c, FOR_COOKIE);
    deleteCookie(c, FOR_COOKIE, { path: "/" });
    deleteCookie(c, STATE_COOKIE, { path: "/" });
    deleteCookie(c, VERIFIER_COOKIE, { path: "/" });
    if (!code || !state || !verifier || state !== expected) return c.redirect(`${await appUrlFor(c)}/${signInFor === "start" ? "start" : "login"}?error=state`);
    if (a.mode === "unknown") return c.redirect("/login?error=unknown_company");

    const tokens = await google(c).validateAuthorizationCode(code, verifier);
    const claims = decodeIdToken(tokens.idToken()) as Record<string, unknown>;
    const who: VerifiedIdentity = {
      email: String(claims.email ?? "").toLowerCase(),
      name: String(claims.name ?? claims.email ?? ""),
      emailVerified: claims.email_verified === true,
      googleSub: typeof claims.sub === "string" ? claims.sub : null,
    };
    if (signInFor === "start") {
      // Starting a company needs a real address, and nothing else: they may be in no company yet.
      if (!who.emailVerified || !who.email) return c.redirect(`${await appUrlFor(c)}/start?error=unverified`);
      setCookie(c, SIGN_UP_TICKET_COOKIE, await createPick(c.env.DB, { email: who.email, name: who.name, googleSub: who.googleSub }, Date.now(), "signup"), cookieOpts(c, 3600));
      return c.redirect(`${await appUrlFor(c)}/start`);
    }
    if (signInFor === "owner") {
      // Roster staff: the list decides, no company is involved.
      if (!who.emailVerified || !isStaff(c.env, who.email)) return c.redirect(`${ownerUrl(c.env)}?error=not_staff&tried=${encodeURIComponent(who.email.slice(0, 200))}`);
      await createStaffSession(c, { email: who.email, name: who.name });
      return c.redirect(ownerUrl(c.env));
    }
    const result = await admit(c, who, a.mode === "company" ? a.org.id : null);
    if (result.ok === "pick") {
      // One Google account, several companies: ask which one (on the root address only).
      const pick = await createPick(c.env.DB, who);
      setCookie(c, PICK_COOKIE, pick, cookieOpts(c, 600));
      return c.redirect(`${await appUrlFor(c)}/pick-company`);
    }
    // PUB1: say which Google account was tried, so a person on the wrong account can tell.
    if (!result.ok) return refused(c, result.reason, who.email);
    return finish(c, result);
  })
  /** Pick your company: the companies this Google account may enter (docs/adr/0067). */
  .get("/pick", async (c) => {
    const who = await readPick(c.env.DB, getCookie(c, PICK_COOKIE));
    if (!who) return c.json({ error: "expired" }, 400);
    const d = db(c.env.DB);
    const [users, scribes] = await Promise.all([
      d.select({ orgId: schema.users.orgId }).from(schema.users).where(eq(schema.users.email, who.email)),
      d.select({ orgId: schema.scribes.orgId }).from(schema.scribes).where(and(eq(schema.scribes.workEmail, who.email), isNull(schema.scribes.userId))),
    ]);
    const choices: CompanyChoice[] = [];
    for (const orgId of new Set([...users, ...scribes].map((r) => r.orgId))) {
      const org = await companyById(c.env.DB, orgId);
      if (org?.slug && org.status === "active") choices.push({ slug: org.slug, name: org.name, logoUrl: logoUrl(org) });
    }
    choices.sort((x, y) => x.name.localeCompare(y.name));
    return c.json({ email: who.email, companies: choices });
  })
  .post("/pick", async (c) => {
    const ticket = getCookie(c, PICK_COOKIE);
    const who = await readPick(c.env.DB, ticket);
    if (!who || !ticket) return c.json({ error: "expired", message: "That took too long. Sign in again." }, 400);
    const { slug } = PickCompanyInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const org = await d.select({ id: schema.orgs.id }).from(schema.orgs).where(eq(schema.orgs.slug, slug)).get();
    if (!org) return c.json({ error: "not_invited" }, 403);
    const result = await admit(c, { ...who, emailVerified: true }, org.id);
    if (result.ok !== true) return c.json({ error: result.ok === false ? result.reason : "not_invited" }, 403);
    await usePick(c.env.DB, ticket);
    deleteCookie(c, PICK_COOKIE, { path: "/" });
    const res = await finish(c, result);
    // The page navigates itself; hand it the address instead of following a redirect in fetch.
    return c.json({ ok: true, to: res.headers.get("location") });
  })
  /** Finishes a sign-in begun on the root address: a one-time code, used on the company's own address. */
  .get("/handoff", async (c) => {
    const a = await addressOf(c);
    if (a.mode !== "company") return c.redirect("/login?error=state");
    const used = await redeemHandoff(c.env.DB, c.req.query("code") ?? "", a.org.id);
    if (!used) return c.redirect("/login?error=state");
    await createSession(c, used.userId);
    c.executionCtx.waitUntil(logSignIn(c, used.userId));
    return c.redirect(used.next === "gmail" ? "/api/task-rules/google/connect?from=signin" : used.next === "today" ? "/today" : "/");
  })
  /** Local development only: sign in as an email without Google. Disabled unless DEV_LOGIN=1. */
  .post("/dev-login", async (c) => {
    if (c.env.DEV_LOGIN !== "1") return c.json({ error: "not_found" }, 404);
    const { email, company, for: signInFor } = z.object({ email: z.string().email(), company: z.string().optional(), for: z.literal("owner").optional() }).parse(await c.req.json());
    const a = await addressOf(c);
    if (signInFor === "owner") {
      if (a.mode === "company" || !isStaff(c.env, email)) return c.json({ error: "not_staff", message: "That email isn't on the Roster staff list." }, 403);
      await createStaffSession(c, { email, name: email.split("@")[0] ?? email });
      return c.json({ ok: true });
    }
    let onlyOrgId = a.mode === "company" ? a.org.id : null;
    if (!onlyOrgId && company) onlyOrgId = (await db(c.env.DB).select({ id: schema.orgs.id }).from(schema.orgs).where(eq(schema.orgs.slug, company)).get())?.id ?? "none";
    const result = await admit(c, { email, name: email.split("@")[0] ?? email, emailVerified: true, googleSub: null }, onlyOrgId);
    if (result.ok === "pick") return c.json({ error: "pick_company" }, 409);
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
    const a = await addressOf(c);
    // A second, per-address limit: the IP limit alone would let many machines flood one inbox.
    const perEmail = await hit(c.env.DB, { bucket: "email-link-to", max: 3, windowSeconds: 600 }, parsed.data.email).catch(() => ({ ok: true }));
    if (perEmail.ok) c.executionCtx.waitUntil(sendSignInLink(c.env, parsed.data.email, { orgId: a.mode === "company" ? a.org.id : null }).catch((e) => console.error("sign-in link failed", e)));
    return c.json({ ok: true });
  })
  .post("/email-link/redeem", async (c) => {
    const parsed = RedeemLinkInput.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return c.json({ error: "expired", message: "This sign-in link has expired or was already used." }, 400);
    const a = await addressOf(c);
    const userId = await redeemSignInLink(db(c.env.DB), parsed.data.token, Date.now(), a.mode === "company" ? a.org.id : a.mode === "single" ? null : "none");
    if (!userId) return c.json({ error: "expired", message: "This sign-in link has expired or was already used." }, 400);
    const token = await createSession(c, userId);
    c.executionCtx.waitUntil(logSignIn(c, userId));
    return c.json({ ok: true, token });
  })
  /** Owner console (docs/adr/0071): staff sign out of the console only. */
  .post("/owner/logout", async (c) => {
    await endStaffSession(c);
    return c.json({ ok: true });
  })
  /** Roster support opens a company that let them in: a one-time code from the owner console. */
  .get("/support", async (c) => c.redirect((await startSupport(c, c.req.query("code") ?? "")) ? "/" : "/login?error=support_ended"))
  .post("/support/leave", async (c) => {
    await leaveSupport(c);
    return c.json({ ok: true, to: ownerUrl(c.env) });
  })
  .post("/logout", async (c) => {
    // While looking as support, signing out ends the looking, not staff's own sign-in.
    if (getCookie(c, SUPPORT_COOKIE)) await leaveSupport(c);
    else await destroySession(c);
    return c.json({ ok: true });
  });

/** Sign-ins go in the Activity Log too. */
async function logSignIn(c: Context<AppEnv>, userId: string) {
  // By id only: the id is the user a session was just started for, and the log row takes their own orgId.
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
