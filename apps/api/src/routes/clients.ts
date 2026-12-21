/**
 * Clients page (docs/adr/0035). A Client is a university or health system (e.g. University of
 * Miami): its Sites, its Divisions (which group its Providers), its Scribes and its home chat.
 * Mounted at /api/clients (managers):
 *   GET  /overview                 every Client I see, with Sites, Divisions, Chief Scribes and Scribe counts,
 *                                  plus what isn't placed in a Client yet
 *   PUT  /:id/divisions            edit_directory: { divisionIds } the Divisions of this Client (moved from any other)
 *   PUT  /seniors/:userId          Senior Account Manager only: { clientIds } a Senior Chief Scribe's Clients (empty = all)
 *
 * Creating, renaming and deleting a Client and setting its Sites stay at /api/client-reports/clients.
 */
import { Hono } from "hono";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { allowed, SetClientDivisionsInput, SetSeniorClientsInput, seesAllDivisions, type ClientsPage } from "@scribe-ops/shared";
import { requireAdmin, requireManager } from "../auth/session";
import { db, schema } from "../db/client";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import type { AppEnv } from "../env";
import { clientScopeOf, clientsOfScribes, loadWall } from "../clients/wall";
import { moveNodes, setManagerNodes } from "../structure/service";

const { clients, divisions, managerDivisions, managerClients, users, scribes } = schema;

export const clientRoutes = new Hono<AppEnv>()
  .get("/overview", requireAdmin(), async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const wall = await loadWall(d, u.orgId);
    const [scope, clientRows, siteRows, divRows, chiefs, scribeRows, channels, seniors, assigned] = await Promise.all([
      clientScopeOf(d, u, wall),
      d.select({ id: clients.id, name: clients.name, internal: clients.internal }).from(clients).where(eq(clients.orgId, u.orgId)).orderBy(asc(clients.name)),
      d.select({ id: schema.sites.id, name: schema.sites.name }).from(schema.sites).where(eq(schema.sites.orgId, u.orgId)).orderBy(asc(schema.sites.name)),
      d.select({ id: divisions.id, name: divisions.name, clientId: divisions.clientId }).from(divisions).where(eq(divisions.orgId, u.orgId)).orderBy(asc(divisions.name)),
      d
        .select({ divisionId: managerDivisions.divisionId, name: users.name })
        .from(managerDivisions)
        .innerJoin(users, eq(users.id, managerDivisions.userId))
        .where(and(eq(users.orgId, u.orgId), isNull(users.removedAt))),
      d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(and(eq(scribes.orgId, u.orgId), eq(scribes.active, true))).orderBy(asc(scribes.name)),
      d
        .select({ id: schema.chatChannels.id, clientId: schema.chatChannels.clientId })
        .from(schema.chatChannels)
        .where(and(eq(schema.chatChannels.orgId, u.orgId), eq(schema.chatChannels.kind, "client"))),
      d.select({ userId: users.id, name: users.name }).from(users).where(and(eq(users.orgId, u.orgId), eq(users.role, "senior_chief"), isNull(users.removedAt))).orderBy(asc(users.name)),
      d.select({ userId: managerClients.userId, clientId: managerClients.clientId }).from(managerClients).innerJoin(users, eq(users.id, managerClients.userId)).where(eq(users.orgId, u.orgId)),
    ]);
    const ofScribe = await clientsOfScribes(d, u.orgId, wall, scribeRows.map((s) => s.id), "client");
    const sees = (clientId: string) => scope === "all" || scope.includes(clientId);
    const page: ClientsPage = {
      clients: clientRows.filter((x) => sees(x.id)).map((x) => ({
        id: x.id,
        name: x.name,
        sites: siteRows.filter((s) => wall.siteClient.get(s.id) === x.id),
        divisions: divRows
          .filter((v) => v.clientId === x.id)
          .map((v) => ({ id: v.id, name: v.name, chiefs: chiefs.filter((ch) => ch.divisionId === v.id).map((ch) => ch.name) })),
        scribeCount: scribeRows.filter((s) => (ofScribe.get(s.id) ?? []).includes(x.id)).length,
        chatChannelId: channels.find((ch) => ch.clientId === x.id)?.id ?? null,
        ...(x.internal ? { internal: true } : {}),
      })),
      unplacedSites: siteRows.filter((s) => !wall.siteClient.has(s.id)),
      unplacedDivisions: divRows.filter((v) => !v.clientId).map(({ id, name }) => ({ id, name })),
      unplacedScribes: u.role === "chief_scribe" ? [] : scribeRows.filter((s) => !(ofScribe.get(s.id) ?? []).length),
      seniorChiefs: seesAllDivisions(u.role)
        ? seniors.map((s) => ({ ...s, clientIds: assigned.filter((a) => a.userId === s.userId).map((a) => a.clientId) }))
        : [],
      canAssignSeniors: allowed(u, "top_access"),
    };
    return c.json(page);
  })
  .put("/:id/divisions", requireManager("edit_directory"), async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const id = c.req.param("id");
    const client = await d.select({ id: clients.id, name: clients.name }).from(clients).where(and(eq(clients.id, id), eq(clients.orgId, u.orgId))).get();
    const scope = await clientScopeOf(d, u);
    if (!client || (scope !== "all" && !scope.includes(client.id))) return c.json({ error: "not_found" }, 404);
    const { divisionIds } = SetClientDivisionsInput.parse(await c.req.json());
    const ids = [...new Set(divisionIds)];
    if (ids.length) {
      const known = await d.select({ id: divisions.id }).from(divisions).where(and(eq(divisions.orgId, u.orgId), inArray(divisions.id, ids)));
      if (known.length !== ids.length) return c.json({ error: "not_found" }, 404);
    }
    // Divisions are Nodes of the org structure (docs/adr/0056): ones left out leave this Client,
    // ones added move in (keeping any group they already sit in inside it).
    const now = await d.select({ id: divisions.id, clientId: divisions.clientId }).from(divisions).where(eq(divisions.orgId, u.orgId));
    const leaving = now.filter((v) => v.clientId === client.id && !ids.includes(v.id)).map((v) => v.id);
    const joining = ids.filter((id) => now.find((v) => v.id === id)?.clientId !== client.id);
    if (leaving.length) await moveNodes(d, u.orgId, leaving, null);
    if (joining.length) await moveNodes(d, u.orgId, joining, client.id);
    setActivity(c, { entityType: "site", entityId: client.id, summary: `Set the divisions of ${client.name}` });
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "site", id: client.id, op: "update" }));
    return c.json({ ok: true });
  })
  .put("/seniors/:userId", requireManager("team"), async (c) => {
    const u = c.var.user;
    if (!allowed(u, "top_access")) return c.json({ error: "forbidden", message: "Only someone with top access assigns clients." }, 403);
    const d = db(c.env.DB);
    const who = await d
      .select({ id: users.id, name: users.name, role: users.role })
      .from(users)
      .where(and(eq(users.id, c.req.param("userId")), eq(users.orgId, u.orgId), isNull(users.removedAt)))
      .get();
    if (!who) return c.json({ error: "not_found" }, 404);
    if (who.role !== "senior_chief") return c.json({ error: "not_senior_chief", message: "Only Senior Chief Scribes are assigned clients." }, 400);
    const { clientIds } = SetSeniorClientsInput.parse(await c.req.json());
    const ids = [...new Set(clientIds)];
    if (ids.length) {
      const known = await d.select({ id: clients.id }).from(clients).where(and(eq(clients.orgId, u.orgId), inArray(clients.id, ids)));
      if (known.length !== ids.length) return c.json({ error: "not_found" }, 404);
    }
    await setManagerNodes(d, u.orgId, who.id, ids, "client");
    setActivity(c, { entityType: "settings", entityId: who.id, summary: ids.length ? `Gave ${who.name} ${ids.length} client${ids.length === 1 ? "" : "s"}` : `Gave ${who.name} every client` });
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "team", id: who.id, op: "update" }));
    return c.json({ ok: true });
  });
