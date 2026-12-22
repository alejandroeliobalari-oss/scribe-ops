/**
 * Who may open the owner console, and their sign-in (docs/adr/0071). Staff are a list of emails in
 * ROSTER_STAFF_EMAILS, not a role in any company: no company can make someone staff. They sign
 * in with Google on the shared address and get their own short session, apart from any company
 * session, so suspending a company never locks staff out. The list is read on every request.
 */
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { and, eq, gt } from "drizzle-orm";
import { newToken, sha256Hex } from "../auth/session";
import { addressOf, multiCompany, rootUrl } from "../company/address";
import { db, schema } from "../db/client";
import type { AppEnv, Bindings } from "../env";

export const STAFF_COOKIE = "so_staff";
/** A working day: staff can suspend companies, so their sign-in is much shorter than a company's. */
export const STAFF_TTL_MS = 12 * 60 * 60 * 1000;

export interface Staff {
  email: string;
  name: string;
}

export function staffEmails(env: Pick<Bindings, "ROSTER_STAFF_EMAILS" | "FIRST_ADMIN_EMAIL">): string[] {
  const split = (s: string | undefined) => (s ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  const set = split(env.ROSTER_STAFF_EMAILS);
  return set.length ? set : split(env.FIRST_ADMIN_EMAIL);
}

export const isStaff = (env: Bindings, email: string): boolean => staffEmails(env).includes(email.trim().toLowerCase());

/** Where the owner console lives: the shared address, never a company's own. */
export const ownerUrl = (env: Bindings): string => `${multiCompany(env) ? rootUrl(env) : env.APP_URL}/owner`;

const secure = (env: Bindings) => env.API_URL.startsWith("https") || multiCompany(env);

export async function createStaffSession(c: Context<AppEnv>, staff: Staff, now = Date.now()): Promise<string> {
  const token = newToken();
  await db(c.env.DB).insert(schema.staffSessions).values({ id: await sha256Hex(token), email: staff.email.toLowerCase(), name: staff.name, expiresAt: now + STAFF_TTL_MS });
  // Strict: nothing outside the console's own pages may make a request as staff.
  setCookie(c, STAFF_COOKIE, token, { httpOnly: true, secure: secure(c.env), sameSite: "Strict", path: "/", maxAge: STAFF_TTL_MS / 1000 });
  return token;
}

export async function endStaffSession(c: Context<AppEnv>): Promise<void> {
  const token = getCookie(c, STAFF_COOKIE);
  if (token) await db(c.env.DB).delete(schema.staffSessions).where(eq(schema.staffSessions.id, await sha256Hex(token)));
  deleteCookie(c, STAFF_COOKIE, { path: "/" });
}

async function loadStaff(c: Context<AppEnv>, now = Date.now()): Promise<Staff | null> {
  const token = getCookie(c, STAFF_COOKIE);
  if (!token) return null;
  const s = schema.staffSessions;
  const row = await db(c.env.DB).select({ email: s.email, name: s.name }).from(s).where(and(eq(s.id, await sha256Hex(token)), gt(s.expiresAt, now))).get();
  return row && isStaff(c.env, row.email) ? row : null;
}

/** A write must come from the console's own address: to a browser, a company's subdomain is the same site, so SameSite alone doesn't keep it out. */
function sameOrigin(c: Context<AppEnv>): boolean {
  const origin = c.req.header("origin");
  if (!origin) return true;
  if (origin === c.env.APP_URL || origin === c.env.API_URL) return true;
  try {
    const from = new URL(origin);
    // Local development: the web app's dev server answers on another port.
    if (c.env.DEV_LOGIN === "1" && from.hostname === "localhost") return true;
    return from.host === (c.req.header("host") ?? new URL(c.req.url).host);
  } catch {
    return false;
  }
}

/** Owner console routes only. Sets c.var.staff. On a company's own address the console doesn't exist. */
export function requireStaff(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const a = await addressOf(c);
    if (a.mode === "company" || a.mode === "unknown") return c.json({ error: "wrong_address", to: ownerUrl(c.env) }, 404);
    const staff = await loadStaff(c);
    if (!staff) return c.json({ error: "unauthenticated" }, 401);
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && !sameOrigin(c)) return c.json({ error: "forbidden_origin" }, 403);
    c.set("staff", staff);
    c.header("cache-control", "no-store");
    await next();
  };
}
