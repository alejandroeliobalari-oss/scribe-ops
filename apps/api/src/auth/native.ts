/**
 * Owned by workstream: Android and Mac wrappers + widget.
 *
 * Google sign-in for the Android and Mac apps. Google refuses OAuth inside
 * embedded web views, so the apps sign in through the system browser and get
 * the session back through the scribeops:// link, PKCE style:
 *
 * 1. App makes a random `verifier`, opens GET /auth/native/start?challenge=<b64url sha256(verifier)>
 *    in the system browser. That remembers the challenge in a cookie and runs the normal Google login.
 * 2. The Google callback (auth/routes.ts) sees the cookie and sends the browser to /auth/native/finish,
 *    which ends the browser's own session and redirects to scribeops://auth/callback?code=<one-time code>.
 * 3. The app redeems code + verifier (valid 2 minutes, once):
 *    - Android: POST /auth/native/redeem -> { token } (bearer for the widget, also set as the web view cookie).
 *    - Mac: loads GET /auth/native/exchange?code&verifier in its web view, which sets the cookie and opens the app.
 * A stolen code is useless without the verifier, which never leaves the app.
 */
import { Hono, type Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";
import { createSession, destroySession, loadUser, newToken, sha256Hex } from "./session";

export const NATIVE_SCHEME_CALLBACK = "scribeops://auth/callback";
const NATIVE_COOKIE = "so_native";
const HANDOFF_TTL_MS = 2 * 60 * 1000;
const b64url = /^[A-Za-z0-9_-]+$/;
const Challenge = z.string().length(43).regex(b64url);
const Verifier = z.string().min(43).max(128).regex(b64url);

function base64url(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function challengeFor(verifier: string): Promise<string> {
  return base64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
}

/** Handoff rows live in `sessions` under a prefixed id, so they can never pass as a session token hash. */
async function handoffId(code: string, challenge: string): Promise<string> {
  return `handoff_${await sha256Hex(`${code}:${challenge}`)}`;
}

/**
 * Where the Google callback sends the browser once it is done. Native sign-ins
 * continue at /auth/native/finish; everything else goes to the web app as before.
 */
export function afterLoginRedirect(c: Context<AppEnv>, error?: string): string {
  if (getCookie(c, NATIVE_COOKIE)) return `/auth/native/finish${error ? `?error=${encodeURIComponent(error)}` : ""}`;
  return error ? `${c.env.APP_URL}/login?error=${error}` : c.env.APP_URL;
}

async function consume(c: Context<AppEnv>, code: string, verifier: string): Promise<string | null> {
  const id = await handoffId(code, await challengeFor(verifier));
  const row = await db(c.env.DB)
    .delete(schema.sessions)
    .where(eq(schema.sessions.id, id))
    .returning({ userId: schema.sessions.userId, expiresAt: schema.sessions.expiresAt })
    .get();
  return row && row.expiresAt > Date.now() ? row.userId : null;
}

const Redeem = z.object({ code: z.string().min(1).max(100), verifier: Verifier });

export const nativeAuthRoutes = new Hono<AppEnv>()
  .get("/start", (c) => {
    const challenge = Challenge.safeParse(c.req.query("challenge"));
    if (!challenge.success) return c.json({ error: "invalid_challenge" }, 400);
    setCookie(c, NATIVE_COOKIE, challenge.data, {
      httpOnly: true,
      secure: c.env.API_URL.startsWith("https"),
      sameSite: "Lax",
      path: "/",
      maxAge: 600,
    });
    return c.redirect("/auth/google/login");
  })
  .get("/finish", async (c) => {
    const challenge = getCookie(c, NATIVE_COOKIE);
    deleteCookie(c, NATIVE_COOKIE, { path: "/" });
    if (!challenge || !Challenge.safeParse(challenge).success) return c.redirect(c.env.APP_URL);
    const error = c.req.query("error");
    if (error) return c.redirect(`${NATIVE_SCHEME_CALLBACK}?error=${encodeURIComponent(error)}`);
    const user = await loadUser(c);
    if (!user) return c.redirect(`${NATIVE_SCHEME_CALLBACK}?error=state`);
    // The browser only carried the sign-in; the app gets its own session below.
    await destroySession(c);
    const code = newToken();
    await db(c.env.DB)
      .insert(schema.sessions)
      .values({ id: await handoffId(code, challenge), userId: user.userId, expiresAt: Date.now() + HANDOFF_TTL_MS });
    return c.redirect(`${NATIVE_SCHEME_CALLBACK}?code=${code}`);
  })
  /** Android: turns code + verifier into a bearer token for the widget and the web view cookie. */
  .post("/redeem", async (c) => {
    const { code, verifier } = Redeem.parse(await c.req.json());
    const userId = await consume(c, code, verifier);
    if (!userId) return c.json({ error: "invalid_code" }, 400);
    const token = await createSession(c, userId);
    return c.json({ token });
  })
  /** Mac: opened inside the app's web view; sets the session cookie there and opens the web app. */
  .get("/exchange", async (c) => {
    const parsed = Redeem.safeParse(c.req.query());
    const userId = parsed.success ? await consume(c, parsed.data.code, parsed.data.verifier) : null;
    if (!userId) return c.redirect(`${c.env.APP_URL}/login?error=state`);
    await createSession(c, userId);
    return c.redirect(c.env.APP_URL);
  });
