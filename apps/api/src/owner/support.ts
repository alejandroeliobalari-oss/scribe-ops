/**
 * Support access (docs/adr/0071). Roster staff can look inside a company only while one of its
 * managers has let them in (Settings > Security), for a set time, and only to read. The company
 * sees everything that was opened. Ending the grant ends every open support session at once, since
 * each request checks the grant again.
 */
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { permissionsOf, type SupportGrantInput, type SupportGrantView, type SupportViewEntry } from "@scribe-ops/shared";
import { recordActivity } from "../activity/record";
import { newToken, sha256Hex } from "../auth/session";
import { addressOf, multiCompany } from "../company/address";
import { HANDOFF_TTL_MS } from "../company/handoff";
import { db, newId, schema } from "../db/client";
import type { AppEnv, Bindings, SessionUser } from "../env";
import { isStaff, type Staff } from "./staff";

const g = schema.supportGrants;
const s = schema.supportSessions;
const v = schema.supportViews;

export const SUPPORT_COOKIE = "so_support";

type GrantRow = typeof g.$inferSelect;
const isActive = (r: Pick<GrantRow, "endsAt" | "endedAt">, now = Date.now()) => !r.endedAt && Date.parse(r.endsAt) > now;

/**
 * What support never sees, even with access: people's messages and email, files, exports and
 * backups, sign-in security, and personal or AI tools that act for one person.
 */
const CLOSED = [
  "chat", "portal", "messages", "notices", "shift-comments", "email", "assistant", "insights", "ai", "task-rules", "whatsapp",
  "documents", "photos", "export", "security", "sheets", "help", "feeds",
];
const CLOSED_PATH = new RegExp(`^/api/(${CLOSED.join("|")})(/|$)|/(files?|download|export)(/|$)|\\.(csv|zip|pdf|ics)$`);
export const closedToSupport = (path: string): boolean => CLOSED_PATH.test(path);

// ---- The company's side: letting support in ----------------------------------------

export async function activeGrant(DB: D1Database, orgId: string, now = Date.now()): Promise<GrantRow | null> {
  const row = await db(DB).select().from(g).where(and(eq(g.orgId, orgId), isNull(g.endedAt), gt(g.endsAt, new Date(now).toISOString()))).orderBy(desc(g.endsAt)).get();
  return row ?? null;
}

/** Lets support in until now + hours. A grant already running is replaced, so there is only ever one. */
export async function grantSupport(DB: D1Database, user: Pick<SessionUser, "orgId" | "userId" | "name">, input: SupportGrantInput, now = Date.now()): Promise<GrantRow> {
  await endGrants(DB, user.orgId, user.name, now);
  return db(DB)
    .insert(g)
    .values({
      id: newId("sgr"),
      orgId: user.orgId,
      grantedByUserId: user.userId,
      grantedByName: user.name,
      reason: input.reason?.trim() || null,
      endsAt: new Date(now + input.hours * 3_600_000).toISOString(),
      createdAt: new Date(now).toISOString(),
    })
    .returning()
    .get();
}

/** Ends the running grant, if any, and signs support out. */
export async function endGrants(DB: D1Database, orgId: string, by: string, now = Date.now()): Promise<number> {
  const d = db(DB);
  const at = new Date(now).toISOString();
  const ended = await d.update(g).set({ endedAt: at, endedByName: by }).where(and(eq(g.orgId, orgId), isNull(g.endedAt), gt(g.endsAt, at))).returning({ id: g.id });
  await d.delete(s).where(eq(s.orgId, orgId));
  return ended.length;
}

const AREAS: Record<string, string> = {
  // Read by the menu and frame of every page, so not a page support chose to open.
  "follow-up": "Every page's menu", tunables: "Every page's menu",
  sites: "Sites", shifts: "Shifts", patterns: "Regular schedules", "open-shifts": "Open shifts", directory: "Directory", "scribe-profiles": "Worker profiles",
  metrics: "Metrics", "admin-tools": "Admin tools", tasks: "Tasks", team: "Team and roles", activity: "Activity", notifications: "Notifications", "time-off": "Time off", "time-cards": "Time cards",
  schedule: "Schedule settings", calendar: "Calendar", coverage: "Coverage", import: "Import", attendance: "Attendance", payroll: "Payroll", people: "People", credentials: "Credentials",
  "provider-tools": "Providers", "shift-tools": "Shift tools", talent: "Training and quality", "admin-health": "System health", "client-reports": "Clients and reports", clients: "Clients",
  structure: "Structure", roles: "Roles", "client-success": "Clients", "client-tools": "Clients", planning: "Planning", "chief-ops": "On call", company: "Company settings",
  words: "Words", leadership: "Leadership", onboarding: "Onboarding", "training-steps": "Training steps", "shift-rules": "Shift rules", booking: "Meetings", "support-access": "Support access",
};
export function areaOf(path: string): string {
  const seg = path.split("/")[2] ?? "";
  return AREAS[seg] ?? (seg ? seg.charAt(0).toUpperCase() + seg.slice(1).replace(/-/g, " ") : "Roster");
}

/** The company's last ten grants and what support opened under each. */
export async function supportGrantViews(DB: D1Database, orgId: string, now = Date.now()): Promise<SupportGrantView[]> {
  const d = db(DB);
  const grants = await d.select().from(g).where(eq(g.orgId, orgId)).orderBy(desc(g.createdAt)).limit(10);
  if (!grants.length) return [];
  const rows = await d.select().from(v).where(and(eq(v.orgId, orgId), inArray(v.grantId, grants.map((x) => x.id)))).orderBy(desc(v.lastAt)).limit(1000);
  return grants.map((x) => ({
    id: x.id,
    grantedBy: x.grantedByName,
    reason: x.reason,
    createdAt: x.createdAt,
    endsAt: x.endsAt,
    endedAt: x.endedAt,
    endedBy: x.endedByName,
    active: isActive(x, now),
    views: rows.filter((r) => r.grantId === x.id).map((r): SupportViewEntry => ({ id: r.id, who: r.staffName, area: areaOf(r.path), path: r.path, views: r.views, lastAt: r.lastAt })),
  }));
}

// ---- Staff's side: looking in ----------------------------------------------------

/** A one-time code for the company's address, or null when the company hasn't let support in. */
export async function openSupport(DB: D1Database, staff: Staff, orgId: string, now = Date.now()): Promise<string | null> {
  const grant = await activeGrant(DB, orgId, now);
  if (!grant) return null;
  const code = newToken();
  await db(DB).insert(schema.authHandoffs).values({ id: await sha256Hex(code), kind: "support", orgId, identity: { email: staff.email, name: staff.name, googleSub: null }, next: grant.id, expiresAt: now + HANDOFF_TTL_MS });
  return code;
}

/** Trades the code for a support session on this address. Single use; the grant is checked again. */
export async function startSupport(c: Context<AppEnv>, code: string, now = Date.now()): Promise<boolean> {
  if (!code || code.length > 200) return false;
  const a = await addressOf(c);
  if (a.mode !== "single" && a.mode !== "company") return false;
  const h = schema.authHandoffs;
  const d = db(c.env.DB);
  const row = await d
    .update(h)
    .set({ usedAt: now })
    .where(and(eq(h.id, await sha256Hex(code)), eq(h.kind, "support"), isNull(h.usedAt), gt(h.expiresAt, now), a.mode === "company" ? eq(h.orgId, a.org.id) : undefined))
    .returning()
    .get();
  if (!row?.orgId || !row.identity || !isStaff(c.env, row.identity.email)) return false;
  const grant = await activeGrant(c.env.DB, row.orgId, now);
  if (!grant || grant.id !== row.next) return false;
  const token = newToken();
  const expiresAt = Date.parse(grant.endsAt);
  await d.insert(s).values({ id: await sha256Hex(token), orgId: row.orgId, grantId: grant.id, staffEmail: row.identity.email, staffName: row.identity.name, expiresAt });
  setCookie(c, SUPPORT_COOKIE, token, { httpOnly: true, secure: c.env.API_URL.startsWith("https") || multiCompany(c.env), sameSite: "Lax", path: "/", maxAge: Math.max(1, Math.floor((expiresAt - now) / 1000)) });
  c.executionCtx.waitUntil(
    recordActivity(c.env, { orgId: row.orgId, actor: { type: "system", userId: null, name: `${row.identity.name} (Roster support)` }, action: "support.open", entityType: "session", entityId: null, summary: "Roster support opened your company to look around (read only)", subject: null }),
  );
  return true;
}

export async function leaveSupport(c: Context<AppEnv>): Promise<void> {
  const token = getCookie(c, SUPPORT_COOKIE);
  if (token) await db(c.env.DB).delete(s).where(eq(s.id, await sha256Hex(token))); // one session, by its secret; it holds its own orgId
  deleteCookie(c, SUPPORT_COOKIE, { path: "/" });
}

/** Asked by every page in the background: not something support chose to open. */
const QUIET = new Set(["/live", "/api/me", "/api/words", "/api/notifications"]);
const CACHE = "roster.support";

const refuse = (error: string, message: string): never => {
  throw new HTTPException(403, { res: Response.json({ error, message }, { status: 403 }) });
};

/**
 * The stand-in user for a request made under support access, or null when this browser isn't
 * looking as support. Throws 403 for anything support may not do. Every address opened is recorded.
 * `check` is the caller's company check (status and address).
 */
export async function loadSupportUser(c: Context<AppEnv>, check: (orgId: string, status: "active" | "suspended" | "closed") => Promise<void>, now = Date.now()): Promise<SessionUser | null> {
  const token = getCookie(c, SUPPORT_COOKIE);
  if (!token || c.req.header("authorization")) return null;
  // A route can ask who's signed in more than once; the view counts once.
  const seen = c as unknown as { [CACHE]?: SessionUser };
  if (seen[CACHE]) return seen[CACHE];
  const d = db(c.env.DB);
  const row = await d
    .select({ session: s, grant: g, status: schema.orgs.status })
    .from(s)
    .innerJoin(g, and(eq(g.id, s.grantId), eq(g.orgId, s.orgId)))
    .innerJoin(schema.orgs, eq(schema.orgs.id, s.orgId))
    .where(eq(s.id, await sha256Hex(token)))
    .get();
  if (!row || !isActive(row.grant, now) || row.session.expiresAt <= now || !isStaff(c.env, row.session.staffEmail)) {
    // Say so once, then this browser is itself again. The cookie goes in the refusal: a thrown answer skips c's headers.
    const headers = { "set-cookie": `${SUPPORT_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax` };
    throw new HTTPException(403, { res: Response.json({ error: "support_ended", message: "Support access has ended." }, { status: 403, headers }) });
  }
  const { session, grant } = row;
  await check(session.orgId, row.status);
  const path = c.req.path;
  if (c.req.method !== "GET" && c.req.method !== "HEAD") refuse("support_read_only", "Support can look but not change anything.");
  if (closedToSupport(path)) refuse("support_closed", "Support can't open messages, email, files or exports.");
  const at = new Date(now).toISOString();
  // Recorded before anything is answered: a view that can't be recorded isn't given.
  if (!QUIET.has(path)) await d
    .insert(v)
    .values({ id: newId("svw"), orgId: session.orgId, grantId: grant.id, staffEmail: session.staffEmail, staffName: session.staffName, path: path.slice(0, 300), firstAt: at, lastAt: at })
    .onConflictDoUpdate({ target: [v.grantId, v.staffEmail, v.path], set: { views: sql`${v.views} + 1`, lastAt: at } });
  return (seen[CACHE] = {
    userId: "usr_roster_support",
    orgId: session.orgId,
    email: session.staffEmail,
    name: `${session.staffName} (Roster support)`,
    role: "account_manager",
    permissions: permissionsOf("account_manager"),
    roleId: "account_manager",
    roleName: "Roster support",
    scribeId: null,
    divisionIds: null,
    clientIds: null,
    support: { staffEmail: session.staffEmail, staffName: session.staffName, grantId: grant.id, endsAt: grant.endsAt },
  });
}

/** Companies with support access on now, and until when. */
export async function supportUntil(env: Bindings, now = Date.now()): Promise<Map<string, string>> {
  // Every company's running grant (orgId is the key): the console lists all companies.
  const rows = await db(env.DB).select({ orgId: g.orgId, endsAt: g.endsAt }).from(g).where(and(isNull(g.endedAt), gt(g.endsAt, new Date(now).toISOString())));
  return new Map(rows.map((r) => [r.orgId, r.endsAt]));
}
