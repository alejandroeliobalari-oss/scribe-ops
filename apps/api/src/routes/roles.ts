/**
 * Custom roles (readiness WS2, docs/adr/0065). Mounted at /api/roles:
 *   GET    /             every manager: the roles (built-in and custom) with who has each
 *   POST   /             manage_roles: { name, description, permissions, reach }
 *   PATCH  /:id          manage_roles: change a role (built-ins too, except the Senior Account Manager's permissions)
 *   POST   /:id/reset    manage_roles: put a built-in role back to its default
 *   DELETE /:id          manage_roles: delete a custom role nobody has
 * Nobody gives or takes away a permission they don't hold themselves (roles/service.ts).
 */
import { Hono, type Context } from "hono";
import { RoleInput, RolePatch, allowed, type RolesPage } from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { db } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { RoleError, createRole, deleteRole, resetRole, roleViews, updateRole, type Editor } from "../roles/service";
import type { AppEnv } from "../env";

type C = Context<AppEnv>;

const editor = (c: C): Editor => ({ userId: c.var.user.userId, orgId: c.var.user.orgId, roleId: c.var.user.roleId, permissions: c.var.user.permissions });

// Holders' sessions read their role on every request; the team list and menus refetch on this.
const changed = (c: C, id: string, op: "create" | "update" | "delete" = "update") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "team", id, op }));

async function run<T>(c: C, f: () => Promise<T>): Promise<T | Response> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof RoleError) return c.json({ error: e.status === 404 ? "not_found" : "invalid", message: e.message }, e.status);
    throw e;
  }
}

export const rolesRoutes = new Hono<AppEnv>()
  .get("/", requireAdmin(), async (c) => {
    const u = c.var.user;
    const page: RolesPage = {
      roles: await roleViews(db(c.env.DB), u.orgId),
      canEdit: allowed(u, "manage_roles"),
      mine: u.permissions,
      myRoleId: u.roleId,
    };
    return c.json(page);
  })
  .post("/", requireManager("manage_roles"), async (c) => {
    const input = RoleInput.parse(await c.req.json());
    const res = await run(c, () => createRole(db(c.env.DB), editor(c), input));
    if (res instanceof Response) return res;
    setActivity(c, { entityType: "settings", entityId: res.id, summary: `Added the role ${res.name}` });
    changed(c, res.id, "create");
    return c.json(res, 201);
  })
  .patch("/:id", requireManager("manage_roles"), async (c) => {
    const input = RolePatch.parse(await c.req.json());
    const res = await run(c, () => updateRole(db(c.env.DB), editor(c), c.req.param("id"), input));
    if (res instanceof Response) return res;
    setActivity(c, { entityType: "settings", entityId: res.id, summary: `Changed the role ${res.name}` });
    changed(c, res.id);
    return c.json(res);
  })
  .post("/:id/reset", requireManager("manage_roles"), async (c) => {
    const res = await run(c, () => resetRole(db(c.env.DB), editor(c), c.req.param("id")));
    if (res instanceof Response) return res;
    setActivity(c, { entityType: "settings", entityId: res.id, summary: `Put the role ${res.name} back to its default` });
    changed(c, res.id);
    return c.json(res);
  })
  .delete("/:id", requireManager("manage_roles"), async (c) => {
    const res = await run(c, () => deleteRole(db(c.env.DB), editor(c), c.req.param("id")));
    if (res instanceof Response) return res;
    setActivity(c, { entityType: "settings", entityId: c.req.param("id"), summary: "Deleted a role" });
    changed(c, c.req.param("id"), "delete");
    return c.body(null, 204);
  });
