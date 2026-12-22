/**
 * Roles as org data (readiness WS2, docs/adr/0065). A role is a name, a set of permissions from
 * the fixed list in access.ts and a reach ("all" groups, or only the ones assigned in Settings >
 * Structure). Every org has the three built-in manager roles; with no rows here they carry
 * Roster's default grants (access.ts) exactly, so nothing changes until someone edits a role. A row with
 * `builtin` set overrides a built-in's name, description and permissions; other rows are custom.
 *
 * users.role keeps the manager kind (kindOfRole) because scoping (which Providers, Scribes and
 * chats someone reaches) still reads it; users.role_id names a custom role. Changes that would
 * move holders to another kind (reach, top access) are refused while anyone has the role.
 */
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import {
  BUILTIN_ROLE_INFO,
  MANAGER_ROLES,
  ROLE_LABELS,
  PERMISSIONS,
  isBuiltinRoleId,
  isManager,
  kindOfRole,
  permissionsOf,
  roleProblems,
  type ManagerRole,
  type Permission,
  type Role,
  type RoleInput,
  type RolePatch,
  type RoleReach,
  type RoleView,
} from "@scribe-ops/shared";
import { alias } from "drizzle-orm/sqlite-core";
import { newId, schema, type DB } from "../db/client";

const { orgRoles, users } = schema;

export interface ResolvedRole {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  reach: RoleReach;
  builtin: boolean;
  changed: boolean;
}

export class RoleError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
  }
}

/** Keeps known permissions only, in the list's order (stored JSON may predate a rename). */
const clean = (ps: readonly string[]): Permission[] => PERMISSIONS.filter((p) => ps.includes(p));

const builtinDefault = (kind: ManagerRole): ResolvedRole => ({
  id: kind,
  ...BUILTIN_ROLE_INFO[kind],
  permissions: permissionsOf(kind),
  builtin: true,
  changed: false,
});

function resolve(row: typeof orgRoles.$inferSelect): ResolvedRole {
  if (row.builtin) {
    const base = builtinDefault(row.builtin);
    const permissions = row.builtin === "account_manager" ? base.permissions : clean(row.permissions);
    const changed = row.name !== base.name || row.description !== base.description || permissions.join() !== base.permissions.join();
    return { ...base, name: row.name, description: row.description, permissions, changed };
  }
  return { id: row.id, name: row.name, description: row.description, permissions: clean(row.permissions), reach: row.reach, builtin: false, changed: false };
}

/** Every role in the org: the three built-ins first (with any changes), then custom roles by name. */
export async function listRoles(d: DB, orgId: string): Promise<ResolvedRole[]> {
  const rows = await d.select().from(orgRoles).where(eq(orgRoles.orgId, orgId)).orderBy(asc(orgRoles.name));
  const builtins = MANAGER_ROLES.map((k) => {
    const row = rows.find((r) => r.builtin === k);
    return row ? resolve(row) : builtinDefault(k);
  });
  return [...builtins, ...rows.filter((r) => !r.builtin).map(resolve)];
}

/**
 * A user's role, for the session: their custom role when set (and still in the org), else the
 * built-in for their kind. Null for Scribes and outside logins, who have no permissions.
 */
export async function roleOfUser(d: DB, orgId: string, kind: Role, roleId: string | null): Promise<ResolvedRole | null> {
  if (!isManager(kind)) return null;
  const rows = await d
    .select()
    .from(orgRoles)
    .where(and(eq(orgRoles.orgId, orgId), roleId ? or(eq(orgRoles.id, roleId), eq(orgRoles.builtin, kind)) : eq(orgRoles.builtin, kind)));
  return roleFromRows(kind, roleId, rows.find((r) => r.id === roleId) ?? null, rows.find((r) => r.builtin === kind) ?? null);
}

/** The custom and built-in-override rows for a user, joined (session loading does this in its one query). */
export const customRole = alias(orgRoles, "custom_role");
export const builtinRole = alias(orgRoles, "builtin_role");
export const roleJoins = {
  custom: and(eq(customRole.id, schema.users.roleId), eq(customRole.orgId, schema.users.orgId)),
  builtin: and(eq(builtinRole.orgId, schema.users.orgId), eq(builtinRole.builtin, schema.users.role)),
};

/** A user's role from their custom role row and their kind's override row (either may be missing). */
export function roleFromRows(kind: Role, roleId: string | null, custom: typeof orgRoles.$inferSelect | null, override: typeof orgRoles.$inferSelect | null): ResolvedRole | null {
  if (!isManager(kind)) return null;
  if (roleId && custom && !custom.builtin) return resolve(custom);
  return override ? resolve(override) : builtinDefault(kind);
}

/** The role with this id in the org (a built-in kind or rol_...), or null. */
export async function findRole(d: DB, orgId: string, id: string): Promise<ResolvedRole | null> {
  return (await listRoles(d, orgId)).find((r) => r.id === id) ?? null;
}

/** Managers holding each role, for the Roles page. */
export async function holdersOf(d: DB, orgId: string): Promise<Map<string, { userId: string; name: string }[]>> {
  const rows = await d
    .select({ userId: users.id, name: users.name, role: users.role, roleId: users.roleId })
    .from(users)
    .where(and(eq(users.orgId, orgId), inArray(users.role, [...MANAGER_ROLES]), isNull(users.removedAt)))
    .orderBy(asc(users.name));
  const out = new Map<string, { userId: string; name: string }[]>();
  for (const r of rows) {
    const key = r.roleId ?? r.role;
    out.set(key, [...(out.get(key) ?? []), { userId: r.userId, name: r.name }]);
  }
  return out;
}

export async function roleViews(d: DB, orgId: string): Promise<RoleView[]> {
  const [roles, holders] = await Promise.all([listRoles(d, orgId), holdersOf(d, orgId)]);
  return roles.map((r) => ({ ...r, holders: holders.get(r.id) ?? [] }));
}

export interface Editor {
  userId: string;
  orgId: string;
  roleId: string | null;
  permissions: readonly Permission[];
}

/** Nobody gives a permission they don't hold themselves, so editing roles can't raise anyone above the editor. */
function checkGrant(me: Editor, before: readonly Permission[], after: readonly Permission[]) {
  const added = after.filter((p) => !before.includes(p));
  const missing = added.filter((p) => !me.permissions.includes(p));
  if (missing.length) throw new RoleError("You can only give permissions you have yourself.", 403);
}

function checkShape(r: { permissions: readonly Permission[]; reach: RoleReach }) {
  const problems = roleProblems(r);
  if (problems.length) throw new RoleError(problems[0]!);
}

async function nameTaken(d: DB, orgId: string, name: string, except?: string): Promise<boolean> {
  const all = await listRoles(d, orgId);
  return all.some((r) => r.id !== except && r.name.trim().toLowerCase() === name.trim().toLowerCase());
}

export async function createRole(d: DB, me: Editor, input: RoleInput): Promise<ResolvedRole> {
  const permissions = clean(input.permissions);
  checkShape({ permissions, reach: input.reach });
  checkGrant(me, [], permissions);
  if (await nameTaken(d, me.orgId, input.name)) throw new RoleError("Another role already has that name.", 409);
  const id = newId("rol");
  const now = new Date().toISOString();
  await d.insert(orgRoles).values({ id, orgId: me.orgId, builtin: null, name: input.name, description: input.description, permissions, reach: input.reach, updatedBy: me.userId, createdAt: now, updatedAt: now });
  return (await findRole(d, me.orgId, id))!;
}

export async function updateRole(d: DB, me: Editor, id: string, patch: RolePatch): Promise<ResolvedRole> {
  const before = await findRole(d, me.orgId, id);
  if (!before) throw new RoleError("not_found", 404);
  if (id === "account_manager" && (patch.permissions || patch.reach)) throw new RoleError("The Senior Account Manager always has every permission.");
  if (before.builtin && patch.reach && patch.reach !== before.reach) throw new RoleError("A built-in role's reach can't change. Make a new role instead.");
  const permissions = patch.permissions ? clean(patch.permissions) : before.permissions;
  const reach = patch.reach ?? before.reach;
  checkShape({ permissions, reach });
  // Top access stays with the Senior Account Manager kind, so "top access" and users.role agree.
  if (before.builtin && permissions.includes("top_access")) throw new RoleError("Top access belongs to the Senior Account Manager. Make a custom role to give it to others.");
  checkGrant(me, before.permissions, permissions);
  // Taking away permissions you don't hold would also be a way to act above yourself.
  const removed = before.permissions.filter((p) => !permissions.includes(p));
  if (removed.some((p) => !me.permissions.includes(p))) throw new RoleError("You can only change permissions you have yourself.", 403);
  if (id === me.roleId && before.permissions.includes("manage_roles") && !permissions.includes("manage_roles")) {
    throw new RoleError("You can't take Manage roles off your own role.");
  }
  if (patch.name && (await nameTaken(d, me.orgId, patch.name, id))) throw new RoleError("Another role already has that name.", 409);
  const after = { ...before, name: patch.name ?? before.name, description: patch.description ?? before.description, permissions, reach };
  if (!before.builtin && kindOfRole(after) !== kindOfRole(before)) {
    const held = (await holdersOf(d, me.orgId)).get(id)?.length ?? 0;
    if (held) throw new RoleError("Move the people with this role to another role before changing its reach or top access.", 409);
  }
  const now = new Date().toISOString();
  if (before.builtin) {
    const kind = id as ManagerRole;
    const values = { name: after.name, description: after.description, permissions: after.permissions, updatedBy: me.userId, updatedAt: now };
    await d
      .insert(orgRoles)
      .values({ id: newId("rol"), orgId: me.orgId, builtin: kind, reach: BUILTIN_ROLE_INFO[kind].reach, createdAt: now, ...values })
      .onConflictDoUpdate({ target: [orgRoles.orgId, orgRoles.builtin], set: values });
  } else {
    await d
      .update(orgRoles)
      .set({ name: after.name, description: after.description, permissions: after.permissions, reach: after.reach, updatedBy: me.userId, updatedAt: now })
      .where(and(eq(orgRoles.id, id), eq(orgRoles.orgId, me.orgId)));
  }
  return (await findRole(d, me.orgId, id))!;
}

/** Puts a built-in role back to Roster's default name and permissions. */
export async function resetRole(d: DB, me: Editor, id: string): Promise<ResolvedRole> {
  if (!isBuiltinRoleId(id)) throw new RoleError("Only built-in roles have a default to go back to.");
  const before = (await findRole(d, me.orgId, id))!;
  checkGrant(me, before.permissions, permissionsOf(id));
  const removed = before.permissions.filter((p) => !permissionsOf(id).includes(p));
  if (removed.some((p) => !me.permissions.includes(p))) throw new RoleError("You can only change permissions you have yourself.", 403);
  await d.delete(orgRoles).where(and(eq(orgRoles.orgId, me.orgId), eq(orgRoles.builtin, id)));
  return builtinDefault(id);
}

export async function deleteRole(d: DB, me: Editor, id: string): Promise<void> {
  if (isBuiltinRoleId(id)) throw new RoleError("Built-in roles can't be deleted.");
  const role = await findRole(d, me.orgId, id);
  if (!role) throw new RoleError("not_found", 404);
  const held = (await holdersOf(d, me.orgId)).get(id)?.length ?? 0;
  if (held) throw new RoleError(`${held === 1 ? "1 person has" : `${held} people have`} this role. Give them another role first.`, 409);
  if (role.permissions.some((p) => !me.permissions.includes(p))) throw new RoleError("You can only delete roles with permissions you have yourself.", 403);
  await d.delete(orgRoles).where(and(eq(orgRoles.id, id), eq(orgRoles.orgId, me.orgId)));
}

/**
 * A labeller for people's roles: a manager's role name (custom or a renamed built-in), else the
 * fixed label (Scribe, Client, Provider team). One query for the whole list.
 */
export async function roleLabeller(d: DB, orgId: string): Promise<(u: { role: Role; roleId?: string | null }) => string> {
  const roles = await listRoles(d, orgId);
  const byId = new Map(roles.map((r) => [r.id, r.name]));
  return (u) => (isManager(u.role) ? (byId.get(u.roleId ?? "") ?? byId.get(u.role)) : undefined) ?? ROLE_LABELS[u.role];
}
