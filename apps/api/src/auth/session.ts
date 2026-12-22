import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { VIEW_AS_HEADER } from "@scribe-ops/shared";
import { dateIn } from "../assistant/util";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Context, MiddlewareHandler } from "hono";
import { db, schema } from "../db/client";
import { orgZone } from "../org-zone";
import { ROLES, allowed, isManager, isOutsideLogin, seesAllDivisions, type Permission } from "@scribe-ops/shared";
import { builtinRole, customRole, roleFromRows, roleJoins, type ResolvedRole } from "../roles/service";
import type { AppEnv, SessionUser } from "../env";
import { deviceName } from "@scribe-ops/shared";
import { getSecuritySettings } from "../ops/settings";
import { initialsOf, liveActor } from "../live/actor";
import { coveringAsBackup } from "../chief-ops/backup";
import { addressOf } from "../company/address";
import { loadSupportUser } from "../owner/support";

/** lastSeenAt is written at most this often, so most requests stay read-only (docs/adr/0016). */
export const TOUCH_EVERY_MS = 5 * 60 * 1000;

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
    .values({
      id: await sha256Hex(token),
      userId,
      expiresAt: Date.now() + SESSION_TTL_MS,
      createdAt: new Date().toISOString(),
      lastSeenAt: Date.now(),
      device: deviceName(c.req.header("user-agent")),
    });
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
  // Roster support looking at this company, read only (docs/adr/0071). Before the person's own session.
  const support = await loadSupportUser(c, (orgId, status) => checkCompany(c, orgId, status));
  if (support) return support;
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
      roleId: schema.users.roleId,
      clientId: schema.users.clientId,
      removedAt: schema.users.removedAt,
      expiresAt: schema.sessions.expiresAt,
      sessionId: schema.sessions.id,
      lastSeenAt: schema.sessions.lastSeenAt,
      orgStatus: schema.orgs.status,
      customRole,
      builtinRole,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .innerJoin(schema.orgs, eq(schema.orgs.id, schema.users.orgId))
    .leftJoin(customRole, roleJoins.custom)
    .leftJoin(builtinRole, roleJoins.builtin)
    .where(eq(schema.sessions.id, await sha256Hex(token)))
    .get();
  if (!row || row.expiresAt < Date.now() || row.removedAt) return null;
  await checkCompany(c, row.orgId, row.orgStatus);
  // A Client login whose Client was deleted has nothing left to see (docs/adr/0036).
  if (row.role === "client" && !row.clientId) return null;
  const scribe = await d
    .select({ id: schema.scribes.id })
    .from(schema.scribes)
    .where(eq(schema.scribes.userId, row.userId))
    .get();
  let divisionIds: string[] | null = null;
  if (isManager(row.role) && !seesAllDivisions(row.role)) {
    const rows = await d
      .select({ id: schema.managerDivisions.divisionId })
      .from(schema.managerDivisions)
      .where(eq(schema.managerDivisions.userId, row.userId));
    divisionIds = rows.map((r) => r.id);
  }
  const clientIds = await assignedClients(d, row.role, row.userId);
  const role = roleFromRows(row.role, row.roleId, row.customRole, row.builtinRole);
  const { expiresAt: _e, removedAt: _r, sessionId, lastSeenAt, roleId: _ri, customRole: _cr, builtinRole: _br, orgStatus: _os, ...user } = row;
  const base: SessionUser = { ...user, ...roleFields(role), scribeId: scribe?.id ?? null, divisionIds, clientIds };
  const result = await withCover(c, base);
  // Session controls: refresh "last seen" now and then, and end sessions idle past the limit.
  const now = Date.now();
  if (lastSeenAt == null || now - lastSeenAt > TOUCH_EVERY_MS) {
    const idleMs = await idleLimitMs(c, result);
    if (idleMs !== null && lastSeenAt != null && now - lastSeenAt > idleMs) {
      await d.delete(schema.sessions).where(eq(schema.sessions.id, sessionId));
      deleteCookie(c, SESSION_COOKIE, { path: "/" });
      return null;
    }
    await d.update(schema.sessions).set({ lastSeenAt: now }).where(eq(schema.sessions.id, sessionId));
  }
  const viewAs = c.req.header(VIEW_AS_HEADER);
  // Off on the live site: the header is ignored and the request is the signed-in person's.
  if (viewAs && viewAs !== result.userId && userSwitcherOn(c.env)) return viewAsUser(c, result, viewAs);
  return result;
}

/**
 * Company checks on every signed-in request (docs/adr/0067). A suspended or closed company's
 * people are refused. On a multi-company site the session must belong to the company whose
 * address this is: a session never crosses addresses (cookies are per address anyway, but a
 * bearer token could be replayed elsewhere). The shared root address has no signed-in pages.
 */
async function checkCompany(c: Context<AppEnv>, orgId: string, status: "active" | "suspended" | "closed"): Promise<void> {
  const refuse = (error: string, more = {}) => {
    throw new HTTPException(403, { res: Response.json({ error, ...more }, { status: 403 }) });
  };
  if (status !== "active") refuse("company_suspended", { status });
  const a = await addressOf(c);
  if (a.mode === "single") return;
  if (a.mode !== "company" || a.org.id !== orgId) refuse("wrong_company");
}

/**
 * View as (ADM5, workstream 8): a senior manager uses Roster exactly as another user does, to try
 * each user type out (user type switcher, 2026-12-20). Writes are allowed and save as that user;
 * the Activity Log names the real person too (actorOf). Starting is logged by
 * POST /api/admin-tools/view-as/:userId.
 */
/** The user type switcher (View as) exists only where USER_SWITCHER=1: local and staging, never live. */
export const userSwitcherOn = (env: AppEnv["Bindings"]): boolean => env.USER_SWITCHER === "1";

async function viewAsUser(c: Context<AppEnv>, real: SessionUser, targetId: string): Promise<SessionUser> {
  if (!allowed(real, "view_as")) {
    throw new HTTPException(403, { res: Response.json({ error: "forbidden" }, { status: 403 }) });
  }
  const target = await sessionUserFor(c, real.orgId, targetId);
  if (!target) throw new HTTPException(404, { res: Response.json({ error: "not_found" }, { status: 404 }) });
  return { ...target, viewAsBy: { userId: real.userId, name: real.name } };
}

/** The SessionUser another user would get, for View as. Null when not in the org or removed. */
export async function sessionUserFor(c: Context<AppEnv>, orgId: string, userId: string): Promise<SessionUser | null> {
  const d = db(c.env.DB);
  const u = await d
    .select({ userId: schema.users.id, orgId: schema.users.orgId, email: schema.users.email, name: schema.users.name, role: schema.users.role, roleId: schema.users.roleId, clientId: schema.users.clientId, removedAt: schema.users.removedAt, customRole, builtinRole })
    .from(schema.users)
    .leftJoin(customRole, roleJoins.custom)
    .leftJoin(builtinRole, roleJoins.builtin)
    .where(and(eq(schema.users.id, userId), eq(schema.users.orgId, orgId)))
    .get();
  if (!u || u.removedAt) return null;
  const scribe = await d.select({ id: schema.scribes.id }).from(schema.scribes).where(eq(schema.scribes.userId, u.userId)).get();
  let divisionIds: string[] | null = null;
  if (isManager(u.role) && !seesAllDivisions(u.role)) {
    divisionIds = (await d.select({ id: schema.managerDivisions.divisionId }).from(schema.managerDivisions).where(eq(schema.managerDivisions.userId, u.userId))).map((r) => r.id);
  }
  const clientIds = await assignedClients(d, u.role, u.userId);
  const role = roleFromRows(u.role, u.roleId, u.customRole, u.builtinRole);
  const { removedAt: _r, roleId: _ri, customRole: _cr, builtinRole: _br, ...rest } = u;
  return withCover(c, { ...rest, ...roleFields(role), scribeId: scribe?.id ?? null, divisionIds, clientIds });
}

/** A user's permissions and role name (docs/adr/0065); nothing for Scribes and outside logins. */
function roleFields(role: ResolvedRole | null): Pick<SessionUser, "permissions" | "roleId" | "roleName"> {
  return role ? { permissions: role.permissions, roleId: role.id, roleName: role.name } : { permissions: [], roleId: null, roleName: null };
}

/** A Senior Chief Scribe's assigned Clients (docs/adr/0035); null when none are set or for other roles. */
async function assignedClients(d: ReturnType<typeof db>, role: SessionUser["role"], userId: string): Promise<string[] | null> {
  if (role !== "senior_chief") return null;
  const rows = await d.select({ id: schema.managerClients.clientId }).from(schema.managerClients).where(eq(schema.managerClients.userId, userId));
  return rows.length ? rows.map((r) => r.id) : null;
}

/**
 * Cover when away (ADM6, workstream 8): while a Chief Scribe is away, the manager covering for
 * them also gets their Divisions. Senior roles already see every Division. One indexed query.
 */
async function withCover(c: Context<AppEnv>, u: SessionUser): Promise<SessionUser> {
  if (!isManager(u.role)) return u;
  const today = dateIn(new Date(), await orgZone(db(c.env.DB), u.orgId));
  const rows = await db(c.env.DB)
    .select({ fromUserId: schema.delegations.fromUserId, name: schema.users.name })
    .from(schema.delegations)
    .innerJoin(schema.users, eq(schema.users.id, schema.delegations.fromUserId))
    .where(and(eq(schema.delegations.toUserId, u.userId), lte(schema.delegations.startsOn, today), gte(schema.delegations.endsOn, today)));
  // Chief backup on days off (SEN5, docs/adr/0047): cover starts by itself while they're off.
  const backups = await coveringAsBackup(db(c.env.DB), u.orgId, u.userId, today).catch(() => []);
  for (const b of backups) if (!rows.some((r) => r.fromUserId === b.userId)) rows.push({ fromUserId: b.userId, name: b.name });
  if (!rows.length) return u;
  const coveringFor = rows.map((r) => ({ userId: r.fromUserId, name: r.name }));
  if (u.divisionIds === null) return { ...u, coveringFor };
  const extra = await db(c.env.DB)
    .select({ id: schema.managerDivisions.divisionId })
    .from(schema.managerDivisions)
    .where(inArray(schema.managerDivisions.userId, rows.map((r) => r.fromUserId)));
  return { ...u, coveringFor, divisionIds: [...new Set([...u.divisionIds, ...extra.map((r) => r.id)])] };
}

/** The idle sign-out limit in ms, or null while idle sign-out is off in Settings > Security. */
export async function idleLimitMs(c: Context<AppEnv>, u: SessionUser): Promise<number | null> {
  const s = await getSecuritySettings(db(c.env.DB), u.orgId);
  return s.idleSignOutOn ? s.idleTimeoutMinutes * 60_000 : null;
}

/**
 * Requires a signed-in user; optionally restricts to roles. Sets c.var.user.
 * With no roles it admits managers and Scribes but never a Client login (docs/adr/0036): a
 * Client only reaches routes that name "client" (or requireSignedIn), so a new route can't
 * leak Scribe or schedule data to a Client by default. Provider logins (docs/adr/0051) likewise
 * only reach routes that name "provider".
 */
export function requireUser(...roles: SessionUser["role"][]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = await loadUser(c);
    if (!user) return c.json({ error: "unauthenticated" }, 401);
    if (roles.length ? !roles.includes(user.role) : isOutsideLogin(user.role)) return c.json({ error: "forbidden" }, 403);
    c.set("user", user);
    await liveActor.run({ id: user.userId, initials: initialsOf(user.name) }, next);
  };
}

/** Anyone signed in, Client logins included: only for routes about the person themselves (who am I, my sessions). */
export const requireSignedIn = () => requireUser(...ROLES);

/**
 * Requires a manager whose role (built-in or custom, docs/adr/0065) has `permission`
 * (packages/shared/src/access.ts). Chief Scribes are further limited to their
 * Divisions' Sites by the helpers in auth/scope.ts.
 */
export function requireManager(permission: Permission = "schedule"): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const user = await loadUser(c);
    if (!user) return c.json({ error: "unauthenticated" }, 401);
    if (!isManager(user.role) || !allowed(user, permission)) return c.json({ error: "forbidden" }, 403);
    c.set("user", user);
    await liveActor.run({ id: user.userId, initials: initialsOf(user.name) }, next);
  };
}

/** Any manager using the admin app (the "schedule" permission). Kept for existing routes. */
export const requireAdmin = () => requireManager("schedule");
