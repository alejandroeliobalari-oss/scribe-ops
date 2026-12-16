import { eq } from "drizzle-orm";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Context, MiddlewareHandler } from "hono";
import { db, schema } from "../db/client";
import type { AppEnv, SessionUser } from "../env";

export const SESSION_COOKIE = "so_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function newToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

/** Creates a session and returns the raw token (sent as a cookie; also accepted as a bearer token). */
export async function createSession(c: Context<AppEnv>, userId: string): Promise<string> {
  const token = newToken();
  await db(c.env.DB)
    .insert(schema.sessions)
    .values({ id: await sha256Hex(token), userId, expiresAt: Date.now() + SESSION_TTL_MS });
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: c.env.API_URL.startsWith("https"),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
  return token;
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  const token = readToken(c);
  if (token) await db(c.env.DB).delete(schema.sessions).where(eq(schema.sessions.id, await sha256Hex(token)));
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

function readToken(c: Context<AppEnv>): string | undefined {
  const auth = c.req.header("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  return getCookie(c, SESSION_COOKIE);
}

export async function loadUser(c: Context<AppEnv>): Promise<SessionUser | null> {
  const token = readToken(c);
  if (!token) return null;
  const d = db(c.env.DB);
  const row = await d
    .select({
      userId: schema.users.id,
      orgId: schema.users.orgId,
      email: schema.users.email,
      name: schema.users.name,
      role: schema.users.role,
      expiresAt: schema.sessions.expiresAt,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(eq(schema.sessions.id, await sha256Hex(token)))
    .get();
  if (!row || row.expiresAt < Date.now()) return null;
  // Roster is admin-only for now: a Scribe session left from before is treated as signed out.
  if (row.role !== "admin") return null;
  const scribe = await d
    .select({ id: schema.scribes.id })
    .from(schema.scribes)
    .where(eq(schema.scribes.userId, row.userId))
    .get();
  const { expiresAt: _e, ...user } = row;
  return { ...user, scribeId: scribe?.id ?? null };
}

/** Requires a signed-in user; optionally restricts to roles. Sets c.var.user. */
export function requireUser(...roles: SessionUser["role"][]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = await loadUser(c);
    if (!user) return c.json({ error: "unauthenticated" }, 401);
    if (roles.length && !roles.includes(user.role)) return c.json({ error: "forbidden" }, 403);
    c.set("user", user);
    await next();
  };
}
export const requireAdmin = () => requireUser("admin");
