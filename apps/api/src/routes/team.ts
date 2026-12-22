/**
 * Divisions and the management team (docs/adr/0011). Mounted at /api/team:
 *   GET    /divisions             every manager: Divisions with their Providers and Chief Scribes
 *   POST   /divisions             team: { name }
 *   PATCH  /divisions/:id         team: { name }
 *   DELETE /divisions/:id         team: its Providers become unassigned (senior roles only)
 *   GET    /members               team: managers (not Scribes)
 *   POST   /members               team: invite a manager by email; they sign in with Google
 *   PATCH  /members/:id           team: role, name, Divisions
 *   DELETE /members/:id           team: removes their access (signs them out; the account is kept, marked removed)
 * Nobody can change their own role or remove themselves. Anyone on the team can add a Senior
 * Account Manager; only someone with top access can change or remove one (canAssignRole).
 * A member's role is a built-in kind or a custom role (roleId, docs/adr/0065).
 */
import { Hono, type Context } from "hono";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  DivisionInput,
  anchorLevel,
  MANAGER_ROLES,
  TeamMemberInput,
  TeamMemberPatch,
  allowed,
  canAssignRole,
  isManager,
  kindOfRole,
  seesAllDivisions,
  type DivisionView,
  type ManagerRole,
  type Permission,
  type Role,
  type TeamMemberView,
} from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { addNode, clearManagerNodes, deleteNode, ensureStructure, patchNode, setManagerNodes, syncDerived } from "../structure/service";
import { db, newId, schema, type DB } from "../db/client";
import { findRole, roleLabeller, roleOfUser } from "../roles/service";
import { emitLive } from "../live/hub";
import type { AppEnv } from "../env";
import { OTHER_COMPANY_EMAIL, emailInOtherCompany } from "../company/email";

type C = Context<AppEnv>;
const { divisions, managerDivisions: md, users, providers, sessions } = schema;

const live = (c: C, entity: "division" | "team" | "provider", id: string, op: "create" | "update" | "delete" = "update") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op }));

/** Division ids that exist in the org, in the order given. */
async function ownDivisionIds(d: DB, orgId: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await d.select({ id: divisions.id }).from(divisions).where(and(eq(divisions.orgId, orgId), inArray(divisions.id, ids)));
  const ok = new Set(rows.map((r) => r.id));
  return [...new Set(ids)].filter((id) => ok.has(id));
}

/**
 * Senior roles see every Division, so only Chief Scribes keep Division links. The links live in
 * the org structure (docs/adr/0056): this replaces the manager's Division Nodes and keeps any
 * other Nodes they're assigned to (a Region...); manager_divisions follows.
 */
async function setDivisions(d: DB, orgId: string, userId: string, role: ManagerRole, divisionIds: string[]) {
  await setManagerNodes(d, orgId, userId, seesAllDivisions(role) ? [] : divisionIds, "division");
}

/**
 * The role a team form picked (docs/adr/0065): a custom role id, or a built-in kind. Returns the
 * kind to store on users.role, the custom role id (null for built-ins) and whether it has top access.
 */
async function pickedRole(d: DB, orgId: string, input: { role?: ManagerRole; roleId?: string | null }, fallback: ManagerRole) {
  const id = input.roleId || input.role || fallback;
  const role = await findRole(d, orgId, id);
  if (!role) return null;
  return { kind: kindOfRole(role), roleId: role.builtin ? null : role.id, top: role.permissions.includes("top_access") };
}

async function memberViews(d: DB, orgId: string): Promise<TeamMemberView[]> {
  const label = await roleLabeller(d, orgId);
  const rows = await d
    .select({ userId: users.id, name: users.name, email: users.email, role: users.role, roleId: users.roleId, googleSub: users.googleSub, createdAt: users.createdAt })
    .from(users)
    .where(and(eq(users.orgId, orgId), inArray(users.role, [...MANAGER_ROLES]), isNull(users.removedAt)))
    .orderBy(asc(users.name));
  const links = rows.length ? await d.select().from(md).where(inArray(md.userId, rows.map((r) => r.userId))) : [];
  return rows.map((r) => ({
    userId: r.userId,
    name: r.name,
    email: r.email,
    role: r.role as ManagerRole,
    roleId: r.roleId ?? r.role,
    roleName: label({ role: r.role, roleId: r.roleId }),
    divisionIds: links.filter((l) => l.userId === r.userId).map((l) => l.divisionId),
    hasSignedIn: !!r.googleSub,
    invitedAt: r.createdAt,
  }));
}

/**
 * Adds (or brings back) a manager sign-in. Shared by Settings > Team and New chief setup
 * (docs/adr/0042). A Scribe's work email can't be a manager's sign-in.
 */
export async function addManager(
  d: DB,
  me: { orgId: string; userId: string; role: Role; permissions?: readonly Permission[] },
  input: { name: string; email: string; role: ManagerRole; roleId?: string | null; divisionIds: string[] },
): Promise<{ userId: string } | { error: string; message: string; status: 400 | 403 | 409 }> {
  const picked = await pickedRole(d, me.orgId, input, input.role);
  if (!picked) return { error: "invalid_role", message: "That role doesn't exist any more.", status: 400 };
  if (!canAssignRole(me, { to: picked.kind, toTop: picked.top })) return { error: "forbidden", message: "You can't add a manager with that role.", status: 403 };
  const taken = await d.select({ id: users.id, orgId: users.orgId, removedAt: users.removedAt }).from(users).where(and(eq(users.orgId, me.orgId), eq(users.email, input.email))).get();
  if (taken && !taken.removedAt) return { error: "email_taken", message: "Someone already signs in with that email.", status: 409 };
  const scribe = await d.select({ id: schema.scribes.id }).from(schema.scribes).where(and(eq(schema.scribes.orgId, me.orgId), eq(schema.scribes.workEmail, input.email))).get();
  if (scribe) return { error: "email_taken", message: "That email belongs to a Scribe. Use a different email for the manager account.", status: 409 };
  if (await emailInOtherCompany(d, me.orgId, input.email)) return { error: "email_taken", message: OTHER_COMPANY_EMAIL, status: 409 };
  // Re-inviting someone who was removed brings their old account back.
  const userId = taken?.id ?? newId("usr");
  if (taken) await d.update(users).set({ name: input.name, role: picked.kind, roleId: picked.roleId, removedAt: null }).where(eq(users.id, userId));
  else await d.insert(users).values({ id: userId, orgId: me.orgId, email: input.email, name: input.name, role: picked.kind, roleId: picked.roleId, googleSub: null });
  await setDivisions(d, me.orgId, userId, picked.kind, await ownDivisionIds(d, me.orgId, input.divisionIds));
  return { userId };
}

const forbidden = (c: C, message: string) => c.json({ error: "forbidden", message }, 403);

export const teamRoutes = new Hono<AppEnv>()
  // ---- Divisions ------------------------------------------------------------
  .get("/divisions", requireAdmin(), async (c) => {
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const [divs, providerRows, chiefRows] = await Promise.all([
      d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(eq(divisions.orgId, orgId)).orderBy(asc(divisions.name)),
      d.select({ id: providers.id, divisionId: providers.divisionId }).from(providers).where(eq(providers.orgId, orgId)),
      d
        .select({ userId: users.id, name: users.name, divisionId: md.divisionId })
        .from(md)
        .innerJoin(users, eq(users.id, md.userId))
        .where(and(eq(users.orgId, orgId), eq(users.role, "chief_scribe")))
        .orderBy(asc(users.name)),
    ]);
    const body: DivisionView[] = divs.map((v) => ({
      ...v,
      providerIds: providerRows.filter((p) => p.divisionId === v.id).map((p) => p.id),
      chiefs: chiefRows.filter((r) => r.divisionId === v.id).map(({ userId, name }) => ({ userId, name })),
    }));
    return c.json(body);
  })
  .post("/divisions", requireManager("team"), async (c) => {
    const { name } = DivisionInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const level = anchorLevel((await ensureStructure(d, orgId)).levels, "division")!;
    const id = await addNode(d, orgId, { levelId: level.id, name });
    live(c, "division", id, "create");
    return c.json({ id, orgId, name }, 201);
  })
  .patch("/divisions/:id", requireManager("team"), async (c) => {
    const { name } = DivisionInput.parse(await c.req.json());
    const id = c.req.param("id");
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const row = await d.select({ id: divisions.id }).from(divisions).where(and(eq(divisions.id, id), eq(divisions.orgId, orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    await patchNode(d, orgId, id, { name });
    live(c, "division", id);
    return c.json(await d.select().from(divisions).where(eq(divisions.id, id)).get());
  })
  .delete("/divisions/:id", requireManager("team"), async (c) => {
    const id = c.req.param("id");
    const d = db(c.env.DB);
    const orgId = c.var.user.orgId;
    const row = await d.select({ id: divisions.id }).from(divisions).where(and(eq(divisions.id, id), eq(divisions.orgId, orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    // Groups inside it move up; its Providers and chiefs lose it (structure/service.ts).
    await deleteNode(d, orgId, id);
    live(c, "division", id, "delete");
    live(c, "provider", id);
    return c.body(null, 204);
  })

  // ---- Team members ---------------------------------------------------------
  .get("/members", requireManager("team"), async (c) => c.json(await memberViews(db(c.env.DB), c.var.user.orgId)))
  .post("/members", requireManager("team"), async (c) => {
    const input = TeamMemberInput.parse(await c.req.json());
    const me = c.var.user;
    const d = db(c.env.DB);
    const res = await addManager(d, me, input);
    if ("error" in res) return c.json({ error: res.error, message: res.message }, res.status);
    live(c, "team", res.userId, "create");
    return c.json((await memberViews(d, me.orgId)).find((m) => m.userId === res.userId), 201);
  })
  .patch("/members/:id", requireManager("team"), async (c) => {
    const input = TeamMemberPatch.parse(await c.req.json());
    const me = c.var.user;
    const id = c.req.param("id");
    const d = db(c.env.DB);
    const target = await d.select().from(users).where(and(eq(users.id, id), eq(users.orgId, me.orgId))).get();
    if (!target || !isManager(target.role) || target.removedAt) return c.json({ error: "not_found" }, 404);
    const from = target.role as ManagerRole;
    const before = await roleOfUser(d, me.orgId, from, target.roleId);
    const fromTop = !!before?.permissions.includes("top_access");
    const asked = input.role !== undefined || input.roleId !== undefined;
    const picked = asked ? await pickedRole(d, me.orgId, input, from) : { kind: from, roleId: target.roleId, top: fromTop };
    if (!picked) return c.json({ error: "invalid_role", message: "That role doesn't exist any more." }, 400);
    const to = picked.kind;
    const roleChanged = to !== from || (picked.roleId ?? null) !== (target.roleId ?? null);
    if (roleChanged && !canAssignRole(me, { userId: id, from, to, fromTop, toTop: picked.top })) {
      return forbidden(c, id === me.userId ? "You can't change your own role." : "Only someone with top access can change that role.");
    }
    if (fromTop && !allowed(me, "top_access")) return forbidden(c, "Only someone with top access can edit a manager with top access.");
    if (input.name || roleChanged) await d.update(users).set({ ...(input.name ? { name: input.name } : {}), role: to, roleId: picked.roleId }).where(eq(users.id, id));
    // A Senior role keeps no Division links; other Nodes they're assigned to stay (docs/adr/0056).
    if (input.divisionIds) await setDivisions(d, me.orgId, id, to, await ownDivisionIds(d, me.orgId, input.divisionIds));
    else if (to !== from) {
      if (seesAllDivisions(to)) await setManagerNodes(d, me.orgId, id, [], "division");
      else await ensureStructure(d, me.orgId).then(() => syncDerived(d, me.orgId));
    }
    live(c, "team", id);
    return c.json((await memberViews(d, me.orgId)).find((m) => m.userId === id));
  })
  .delete("/members/:id", requireManager("team"), async (c) => {
    const me = c.var.user;
    const id = c.req.param("id");
    if (id === me.userId) return forbidden(c, "You can't remove yourself.");
    const d = db(c.env.DB);
    const target = await d.select().from(users).where(and(eq(users.id, id), eq(users.orgId, me.orgId))).get();
    if (!target || !isManager(target.role) || target.removedAt) return c.json({ error: "not_found" }, 404);
    const targetRole = await roleOfUser(d, me.orgId, target.role, target.roleId);
    if (targetRole?.permissions.includes("top_access") && !allowed(me, "top_access")) return forbidden(c, "Only someone with top access can remove a manager with top access.");
    // Sign them out everywhere and mark the account removed; the row stays because uploads,
    // sent emails and Tasks point at it.
    await d.batch([
      d.delete(sessions).where(eq(sessions.userId, id)),
      d.delete(md).where(eq(md.userId, id)),
      d.update(users).set({ removedAt: new Date().toISOString() }).where(eq(users.id, id)),
    ]);
    await clearManagerNodes(d, me.orgId, id);
    live(c, "team", id, "delete");
    return c.body(null, 204);
  });
