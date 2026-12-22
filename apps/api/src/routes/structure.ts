/**
 * Org structure (docs/adr/0056): Settings > Structure. Mounted at /api/structure.
 *   GET    /                    managers: Levels, groups (Nodes), Sites and who is assigned where
 *   POST   /levels              team: { name, plural?, aboveLevelId? } add one of your own Levels
 *   PATCH  /levels/:id          team: { name?, plural? } rename (Client and Division too)
 *   PUT    /levels/order        team: { levelIds } top first; Division stays at the bottom
 *   DELETE /levels/:id          team: remove one of your own Levels; its groups' contents move up
 *   PUT    /wall                senior managers: { levelId | null } which Level walls workers apart
 *   POST   /nodes               team: { levelId, parentId?, name } add a group
 *   PATCH  /nodes/:id           team: { name?, parentId? } rename or move a group
 *   DELETE /nodes/:id           team: delete a group (a Client or Division goes with it)
 *   PUT    /sites/:id           team: { nodeId | null } the group a Site belongs to
 *   PUT    /managers/:userId    team: { nodeIds } the groups a manager is assigned to
 *
 * Companies with or without clients (docs/adr/0070):
 *   GET    /client-level        managers: what turning clients off would do (clients, logins, blockers)
 *   POST   /client-level        team: start using clients; the top groups go under an "Our own" client
 *   DELETE /client-level        senior managers: stop using clients (at most one real client left)
 *   PUT    /shape               senior managers: { mode } the starting shape, before any groups exist
 *   PATCH  /nodes/:id           also { ourOwn } on a client group
 *
 * Changing the structure needs the team permission and every Client in view, so a Senior Chief
 * Scribe limited to some Clients can't move groups they don't see. Moving the wall decides who
 * sees whom, so only senior managers who see every Client may. Senior Chief Scribes' assignments stay with
 * the Senior Account Manager, as on the Clients page (docs/adr/0035).
 */
import { Hono, type Context } from "hono";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  allowed, LevelInput,
  LevelOrderInput,
  LevelPatch,
  MANAGER_ROLES,
  ManagerNodesInput,
  NodeInput,
  NodePatch,
  SiteNodeInput,
  StartingShapeInput,
  WallInput,
  clientModeOf,
  seesAllDivisions,
  type StructurePage,
} from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { markStep } from "../setup/service";
import { roleLabeller } from "../roles/service";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";
import { clientScopeOf } from "../clients/wall";
import { ensureOrgChannels } from "../chat/service";
import {
  StructureError,
  addClientLevel,
  addLevel,
  addNode,
  applyStartingShape,
  clientLevelImpact,
  removeClientLevel,
  deleteLevel,
  deleteNode,
  ensureStructure,
  patchLevel,
  patchNode,
  reorderLevels,
  setManagerNodes,
  setSiteNodes,
  setWall,
} from "../structure/service";

type C = Context<AppEnv>;
const { users, providers, sites } = schema;

const changed = (c: C, entity: "division" | "site" | "team" = "division", id = "structure") => {
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity, id, op: "update" }));
};

/** Runs a structure change; its problems answer 400/404 with a sentence to show. */
async function run(c: C, f: () => Promise<unknown>) {
  if ((await clientScopeOf(db(c.env.DB), c.var.user)) !== "all") {
    return c.json({ error: "forbidden", message: "Only managers who see every client can change the structure." }, 403);
  }
  try {
    await f();
  } catch (e) {
    if (e instanceof StructureError) return c.json({ error: e.status === 404 ? "not_found" : "invalid", message: e.message }, e.status);
    throw e;
  }
  return null;
}

export const structureRoutes = new Hono<AppEnv>()
  .get("/", requireAdmin(), async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const s = await ensureStructure(d, u.orgId);
    const [siteRows, providerRows, managerRows, scope, clientRows] = await Promise.all([
      d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, u.orgId)).orderBy(asc(sites.name)),
      d.select({ divisionId: providers.divisionId }).from(providers).where(eq(providers.orgId, u.orgId)),
      d
        .select({ userId: users.id, name: users.name, role: users.role, roleId: users.roleId })
        .from(users)
        .where(and(eq(users.orgId, u.orgId), inArray(users.role, [...MANAGER_ROLES]), isNull(users.removedAt)))
        .orderBy(asc(users.name)),
      clientScopeOf(d, u),
      d.select({ id: schema.clients.id, internal: schema.clients.internal }).from(schema.clients).where(eq(schema.clients.orgId, u.orgId)),
    ]);
    const ourOwn = new Set(clientRows.filter((x) => x.internal).map((x) => x.id));
    const label = await roleLabeller(d, u.orgId);
    const siteNode = new Map(s.siteNodes.map((x) => [x.siteId, x.nodeId]));
    const page: StructurePage = {
      mode: clientModeOf(s.levels, clientRows),
      levels: s.levels,
      nodes: s.nodes
        .map((n) => ({
          ...n,
          siteIds: s.siteNodes.filter((x) => x.nodeId === n.id).map((x) => x.siteId),
          providerCount: providerRows.filter((p) => p.divisionId === n.id).length,
          ...(ourOwn.has(n.id) ? { ourOwn: true } : {}),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      sites: siteRows.map((x) => ({ ...x, nodeId: siteNode.get(x.id) ?? null })),
      managers: managerRows.map(({ roleId, ...m }) => ({ ...m, roleName: label({ role: m.role, roleId }), nodeIds: s.managerNodes.filter((x) => x.userId === m.userId).map((x) => x.nodeId) })),
      canEdit: allowed(u, "structure") && scope === "all",
      canAssign: allowed(u, "team") && scope === "all",
      canMoveWall: allowed(u, "structure") && scope === "all" && seesAllDivisions(u.role),
      isAccountManager: allowed(u, "top_access"),
    };
    return c.json(page);
  })
  .post("/levels", requireManager("structure"), async (c) => {
    const input = LevelInput.parse(await c.req.json());
    let id = "";
    const bad = await run(c, async () => (id = await addLevel(db(c.env.DB), c.var.user.orgId, input)));
    if (bad) return bad;
    setActivity(c, { entityType: "settings", entityId: id, summary: `Added the level ${input.name}` });
    changed(c);
    return c.json({ id }, 201);
  })
  .put("/levels/order", requireManager("structure"), async (c) => {
    const { levelIds } = LevelOrderInput.parse(await c.req.json());
    const bad = await run(c, () => reorderLevels(db(c.env.DB), c.var.user.orgId, levelIds));
    if (bad) return bad;
    setActivity(c, { entityType: "settings", entityId: "structure", summary: "Reordered the structure's levels" });
    changed(c);
    return c.json({ ok: true });
  })
  .patch("/levels/:id", requireManager("structure"), async (c) => {
    const input = LevelPatch.parse(await c.req.json());
    const bad = await run(c, () => patchLevel(db(c.env.DB), c.var.user.orgId, c.req.param("id"), input));
    if (bad) return bad;
    setActivity(c, { entityType: "settings", entityId: c.req.param("id"), summary: input.name ? `Renamed a level to ${input.name}` : "Renamed a level" });
    changed(c);
    return c.json({ ok: true });
  })
  .delete("/levels/:id", requireManager("structure"), async (c) => {
    const bad = await run(c, () => deleteLevel(db(c.env.DB), c.var.user.orgId, c.req.param("id")));
    if (bad) return bad;
    await ensureOrgChannels(db(c.env.DB), c.var.user.orgId);
    setActivity(c, { entityType: "settings", entityId: c.req.param("id"), summary: "Removed a level" });
    changed(c);
    return c.body(null, 204);
  })
  .put("/wall", requireManager("structure"), async (c) => {
    if (!seesAllDivisions(c.var.user.role)) return c.json({ error: "forbidden", message: "Only senior managers move the wall." }, 403);
    const { levelId } = WallInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const bad = await run(c, () => setWall(d, c.var.user.orgId, levelId));
    if (bad) return bad;
    // Home chats follow the wall: new groups get one, groups no longer walled have theirs archived.
    await ensureOrgChannels(d, c.var.user.orgId);
    setActivity(c, { entityType: "settings", entityId: "structure", summary: levelId ? "Moved the wall between workers" : "Took the wall between workers away" });
    changed(c);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "chat", id: "channels", op: "update" }));
    return c.json({ ok: true });
  })
  .post("/nodes", requireManager("structure"), async (c) => {
    const input = NodeInput.parse(await c.req.json());
    const d = db(c.env.DB);
    let id = "";
    const bad = await run(c, async () => (id = await addNode(d, c.var.user.orgId, input)));
    if (bad) return bad;
    await ensureOrgChannels(d, c.var.user.orgId);
    setActivity(c, { entityType: "settings", entityId: id, summary: `Added ${input.name} to the structure` });
    changed(c);
    return c.json({ id }, 201);
  })
  .patch("/nodes/:id", requireManager("structure"), async (c) => {
    const input = NodePatch.parse(await c.req.json());
    const d = db(c.env.DB);
    const bad = await run(c, () => patchNode(d, c.var.user.orgId, c.req.param("id"), input));
    if (bad) return bad;
    await ensureOrgChannels(d, c.var.user.orgId);
    const summary = input.name
      ? `Renamed a group to ${input.name}`
      : input.ourOwn !== undefined
        ? input.ourOwn
          ? "Marked a client as Our own"
          : "Made a client a real client again"
        : "Moved a group in the structure";
    setActivity(c, { entityType: "settings", entityId: c.req.param("id"), summary });
    changed(c);
    return c.json({ ok: true });
  })
  .delete("/nodes/:id", requireManager("structure"), async (c) => {
    const d = db(c.env.DB);
    const bad = await run(c, () => deleteNode(d, c.var.user.orgId, c.req.param("id")));
    if (bad) return bad;
    await ensureOrgChannels(d, c.var.user.orgId);
    setActivity(c, { entityType: "settings", entityId: c.req.param("id"), summary: "Deleted a group from the structure" });
    changed(c);
    return c.body(null, 204);
  })
  .get("/client-level", requireAdmin(), async (c) => c.json(await clientLevelImpact(db(c.env.DB), c.var.user.orgId)))
  .post("/client-level", requireManager("structure"), async (c) => {
    const d = db(c.env.DB);
    let made: Awaited<ReturnType<typeof addClientLevel>> | null = null;
    const bad = await run(c, async () => (made = await addClientLevel(d, c.var.user.orgId)));
    if (bad) return bad;
    await ensureOrgChannels(d, c.var.user.orgId);
    setActivity(c, { entityType: "settings", entityId: "structure", summary: "Started using clients" });
    changed(c);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "site", id: "clients", op: "update" }));
    return c.json(made, 201);
  })
  .delete("/client-level", requireManager("structure"), async (c) => {
    // It can take the wall away and removes client logins, so it's for senior managers, like the wall.
    if (!seesAllDivisions(c.var.user.role)) return c.json({ error: "forbidden", message: "Only senior managers stop using clients." }, 403);
    const d = db(c.env.DB);
    let removed = 0;
    const bad = await run(c, async () => (removed = (await removeClientLevel(d, c.var.user.orgId)).loginsRemoved));
    if (bad) return bad;
    await ensureOrgChannels(d, c.var.user.orgId);
    setActivity(c, { entityType: "settings", entityId: "structure", summary: removed ? `Stopped using clients and removed ${removed} client login${removed === 1 ? "" : "s"}` : "Stopped using clients" });
    changed(c);
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "site", id: "clients", op: "update" }));
    c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "chat", id: "channels", op: "update" }));
    return c.json({ loginsRemoved: removed });
  })
  .put("/shape", requireManager("structure"), async (c) => {
    if (!seesAllDivisions(c.var.user.role)) return c.json({ error: "forbidden", message: "Only senior managers set the structure's shape." }, 403);
    const { mode } = StartingShapeInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const bad = await run(c, () => applyStartingShape(d, c.var.user.orgId, mode));
    if (bad) return bad;
    await ensureOrgChannels(d, c.var.user.orgId);
    await markStep(d, c.var.user.orgId, "who", "done");
    setActivity(c, { entityType: "settings", entityId: "structure", summary: mode === "own" ? "Set up for your own locations only" : mode === "both" ? "Set up for clients and your own locations" : "Set up for clients" });
    changed(c);
    return c.json({ ok: true });
  })
  .put("/sites/:id", requireManager("structure"), async (c) => {
    const { nodeId } = SiteNodeInput.parse(await c.req.json());
    const bad = await run(c, () => setSiteNodes(db(c.env.DB), c.var.user.orgId, [c.req.param("id")], nodeId));
    if (bad) return bad;
    setActivity(c, { entityType: "site", entityId: c.req.param("id"), summary: nodeId ? "Placed a site in the structure" : "Took a site out of the structure" });
    changed(c, "site", c.req.param("id"));
    return c.json({ ok: true });
  })
  .put("/managers/:userId", requireManager("team"), async (c) => {
    const me = c.var.user;
    const d = db(c.env.DB);
    const who = await d
      .select({ id: users.id, name: users.name, role: users.role })
      .from(users)
      .where(and(eq(users.id, c.req.param("userId")), eq(users.orgId, me.orgId), isNull(users.removedAt)))
      .get();
    if (!who || !(MANAGER_ROLES as readonly string[]).includes(who.role)) return c.json({ error: "not_found" }, 404);
    if (who.role === "senior_chief" && !allowed(me, "top_access")) return c.json({ error: "forbidden", message: "Only someone with top access assigns senior managers." }, 403);
    if (who.role === "account_manager") return c.json({ error: "invalid", message: "Senior Account Managers see everything, so they aren't assigned groups." }, 400);
    const { nodeIds } = ManagerNodesInput.parse(await c.req.json());
    const bad = await run(c, () => setManagerNodes(d, me.orgId, who.id, nodeIds));
    if (bad) return bad;
    setActivity(c, { entityType: "settings", entityId: who.id, summary: `Set where ${who.name} is assigned` });
    changed(c, "team", who.id);
    return c.json({ ok: true });
  });
