/**
 * Org structure (docs/adr/0056): the company's own Levels and a tree of Nodes, with Sites and
 * managers attached to Nodes. The tree is the source of truth; these older tables are kept in
 * step from it by `syncDerived`, so the code that reads them didn't change:
 * - clients and divisions: one row per Node at the Client and Division Levels (same id, same name);
 * - divisions.client_id: the Division's Client in the tree;
 * - client_sites: the Client a Site's Node is in;
 * - manager_divisions: every Division under a Chief Scribe's Nodes;
 * - manager_clients: every Client a Senior Chief Scribe's Nodes reach.
 *
 * An org gets its structure the first time it's needed (`ensureStructure`): Client > Division,
 * walled by Client, with a Node for each of its Clients and Divisions. Rows added to the older
 * tables some other way (an import, a test) get their Nodes on the next call, so the two never
 * drift apart. Every write here runs ensure, changes the tree, then syncs.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  DEFAULT_LEVELS,
  OUR_OWN_NAME,
  ancestorAt,
  anchorLevel,
  buildTree,
  orderProblem,
  parentProblem,
  reachAt,
  removeClientLevelProblem,
  seesAllDivisions,
  type ClientLevelImpact,
  type ClientMode,
  type LevelInput,
  type LevelPatch,
  type StructureLevel,
  type StructureNode,
  type Tree,
} from "@scribe-ops/shared";
import { newId, schema, type DB } from "../db/client";

const { orgLevels, orgNodes, siteNodes, managerNodes, clients, divisions, clientSites, managerDivisions, managerClients, users, providers } = schema;

export class StructureError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
  }
}

export interface StructureState {
  levels: StructureLevel[];
  nodes: StructureNode[];
  tree: Tree;
  siteNodes: { siteId: string; nodeId: string }[];
  managerNodes: { userId: string; nodeId: string }[];
}

const levelRow = (l: typeof orgLevels.$inferSelect): StructureLevel => ({ id: l.id, name: l.name, plural: l.plural, position: l.position, anchor: l.anchor ?? null, walls: l.walls });

async function read(d: DB, orgId: string): Promise<StructureState> {
  const [lv, nd, sn, mn] = await Promise.all([
    d.select().from(orgLevels).where(eq(orgLevels.orgId, orgId)),
    d.select({ id: orgNodes.id, levelId: orgNodes.levelId, parentId: orgNodes.parentId, name: orgNodes.name }).from(orgNodes).where(eq(orgNodes.orgId, orgId)),
    d.select({ siteId: siteNodes.siteId, nodeId: siteNodes.nodeId }).from(siteNodes).where(eq(siteNodes.orgId, orgId)),
    d.select({ userId: managerNodes.userId, nodeId: managerNodes.nodeId }).from(managerNodes).where(eq(managerNodes.orgId, orgId)),
  ]);
  const levels = lv.map(levelRow).sort((a, b) => a.position - b.position);
  return { levels, nodes: nd, tree: buildTree(levels, nd), siteNodes: sn, managerNodes: mn };
}

async function inChunks<T>(xs: T[], f: (part: T[]) => Promise<unknown>, size = 30) {
  for (let i = 0; i < xs.length; i += size) await f(xs.slice(i, i + size));
}

/** The org's structure, made from its Clients and Divisions the first time, with any rows added elsewhere since given their Nodes. */
export async function ensureStructure(d: DB, orgId: string): Promise<StructureState> {
  let s = await read(d, orgId);
  if (!s.levels.length) {
    await d.insert(orgLevels).values(DEFAULT_LEVELS.map((l) => ({ id: newId("lvl"), orgId, ...l }))).onConflictDoNothing();
    s = await read(d, orgId);
  }
  const clientLevel = anchorLevel(s.levels, "client");
  const divisionLevel = anchorLevel(s.levels, "division")!;
  const [cl, dv, cs, md, mc] = await Promise.all([
    d.select({ id: clients.id, name: clients.name }).from(clients).where(eq(clients.orgId, orgId)),
    d.select({ id: divisions.id, name: divisions.name, clientId: divisions.clientId }).from(divisions).where(eq(divisions.orgId, orgId)),
    d.select({ siteId: clientSites.siteId, clientId: clientSites.clientId }).from(clientSites).where(eq(clientSites.orgId, orgId)),
    d.select({ userId: managerDivisions.userId, id: managerDivisions.divisionId }).from(managerDivisions).innerJoin(users, eq(users.id, managerDivisions.userId)).where(eq(users.orgId, orgId)),
    d.select({ userId: managerClients.userId, id: managerClients.clientId }).from(managerClients).innerJoin(users, eq(users.id, managerClients.userId)).where(eq(users.orgId, orgId)),
  ]);
  let changed = false;
  const has = new Set(s.nodes.map((n) => n.id));
  const newNodes: (typeof orgNodes.$inferInsert)[] = [];
  if (clientLevel) for (const c of cl) if (!has.has(c.id)) newNodes.push({ id: c.id, orgId, levelId: clientLevel.id, parentId: null, name: c.name });
  const clientIds = new Set(cl.map((c) => c.id));
  for (const v of dv) {
    if (!has.has(v.id)) newNodes.push({ id: v.id, orgId, levelId: divisionLevel.id, parentId: v.clientId && clientIds.has(v.clientId) && clientLevel ? v.clientId : null, name: v.name });
  }
  if (newNodes.length) {
    // Parents first: Client Nodes before the Division Nodes under them.
    await inChunks(newNodes, (part) => d.insert(orgNodes).values(part).onConflictDoNothing(), 20);
    changed = true;
  }
  // Anchored Nodes whose row was deleted elsewhere go too; whatever sat inside moves up.
  const rowIds = new Set([...cl.map((c) => c.id), ...dv.map((v) => v.id)]);
  const orphans = s.nodes.filter((n) => {
    const l = s.tree.levelOf.get(n.id);
    return l?.anchor && !rowIds.has(n.id);
  });
  for (const n of orphans) await removeNode(d, orgId, s.tree, n.id);
  if (orphans.length) changed = true;
  if (changed) s = await read(d, orgId);
  // Older links with nothing in the tree yet: Sites in a Client, managers' Divisions and Clients.
  const placedSites = new Set(s.siteNodes.map((x) => x.siteId));
  const siteRows = cs.filter((x) => !placedSites.has(x.siteId) && s.tree.nodes.has(x.clientId)).map((x) => ({ siteId: x.siteId, nodeId: x.clientId, orgId }));
  const covered = (userId: string, nodeId: string) => {
    const level = s.tree.levelOf.get(nodeId);
    return !!level && s.managerNodes.some((m) => m.userId === userId && reachAt(s.tree, m.nodeId, level.id).includes(nodeId));
  };
  const mgrRows = [...md, ...mc].filter((x) => s.tree.nodes.has(x.id) && !covered(x.userId, x.id)).map((x) => ({ userId: x.userId, nodeId: x.id, orgId }));
  if (siteRows.length) await inChunks(siteRows, (part) => d.insert(siteNodes).values(part).onConflictDoNothing());
  if (mgrRows.length) await inChunks(mgrRows, (part) => d.insert(managerNodes).values(part).onConflictDoNothing());
  if (siteRows.length || mgrRows.length) s = await read(d, orgId);
  return s;
}

/**
 * Brings the older tables in step with the tree (see the header). Only what differs is written.
 */
export async function syncDerived(d: DB, orgId: string): Promise<void> {
  // Never ensureStructure here: its healing would undo the change just made. Callers ensure first.
  const s = await read(d, orgId);
  if (!s.levels.length) return;
  const clientLevel = anchorLevel(s.levels, "client");
  const divisionLevel = anchorLevel(s.levels, "division")!;
  const clientOf = (nodeId: string) => (clientLevel ? ancestorAt(s.tree, nodeId, clientLevel.id) : null);

  // Names and divisions.client_id.
  const [cl, dv, cs, roles] = await Promise.all([
    d.select({ id: clients.id, name: clients.name }).from(clients).where(eq(clients.orgId, orgId)),
    d.select({ id: divisions.id, name: divisions.name, clientId: divisions.clientId }).from(divisions).where(eq(divisions.orgId, orgId)),
    d.select({ siteId: clientSites.siteId, clientId: clientSites.clientId }).from(clientSites).where(eq(clientSites.orgId, orgId)),
    d.select({ id: users.id, role: users.role }).from(users).where(eq(users.orgId, orgId)),
  ]);
  for (const c of cl) {
    const n = s.tree.nodes.get(c.id);
    if (n && n.name !== c.name) await d.update(clients).set({ name: n.name }).where(eq(clients.id, c.id));
  }
  for (const v of dv) {
    const n = s.tree.nodes.get(v.id);
    if (!n) continue;
    const want = clientOf(v.id);
    if (n.name !== v.name || want !== v.clientId) await d.update(divisions).set({ name: n.name, clientId: want }).where(eq(divisions.id, v.id));
  }

  // client_sites.
  const wantSites = new Map<string, string>();
  for (const x of s.siteNodes) {
    const c = clientOf(x.nodeId);
    if (c) wantSites.set(x.siteId, c);
  }
  const haveSites = new Map(cs.map((x) => [x.siteId, x.clientId]));
  const dropSites = [...haveSites].filter(([site, c]) => wantSites.get(site) !== c).map(([site]) => site);
  const addSites = [...wantSites].filter(([site, c]) => haveSites.get(site) !== c).map(([siteId, clientId]) => ({ siteId, clientId, orgId }));
  if (dropSites.length) await inChunks(dropSites, (part) => d.delete(clientSites).where(and(eq(clientSites.orgId, orgId), inArray(clientSites.siteId, part))));
  if (addSites.length) await inChunks(addSites, (part) => d.insert(clientSites).values(part));

  // manager_divisions and manager_clients.
  const roleOf = new Map(roles.map((r) => [r.id, r.role]));
  const byUser = new Map<string, string[]>();
  for (const m of s.managerNodes) (byUser.get(m.userId) ?? byUser.set(m.userId, []).get(m.userId)!).push(m.nodeId);
  const userIds = [...new Set([...byUser.keys()])];
  const [md, mc] = await Promise.all([
    d.select({ userId: managerDivisions.userId, id: managerDivisions.divisionId }).from(managerDivisions).innerJoin(users, eq(users.id, managerDivisions.userId)).where(eq(users.orgId, orgId)),
    d.select({ userId: managerClients.userId, id: managerClients.clientId }).from(managerClients).innerJoin(users, eq(users.id, managerClients.userId)).where(eq(users.orgId, orgId)),
  ]);
  for (const id of new Set([...md.map((r) => r.userId), ...mc.map((r) => r.userId)])) if (!byUser.has(id)) userIds.push(id);
  for (const userId of userIds) {
    const role = roleOf.get(userId);
    const nodes = byUser.get(userId) ?? [];
    // Senior roles see every Division (docs/adr/0011), so only Chief Scribes keep Division links.
    const wantDiv = role && !seesAllDivisions(role) ? new Set(nodes.flatMap((n) => reachAt(s.tree, n, divisionLevel.id))) : new Set<string>();
    const wantCli = role === "senior_chief" && clientLevel ? new Set(nodes.flatMap((n) => reachAt(s.tree, n, clientLevel.id))) : new Set<string>();
    const haveDiv = new Set(md.filter((r) => r.userId === userId).map((r) => r.id));
    const haveCli = new Set(mc.filter((r) => r.userId === userId).map((r) => r.id));
    const delDiv = [...haveDiv].filter((x) => !wantDiv.has(x));
    const addDiv = [...wantDiv].filter((x) => !haveDiv.has(x));
    const delCli = [...haveCli].filter((x) => !wantCli.has(x));
    const addCli = [...wantCli].filter((x) => !haveCli.has(x));
    if (delDiv.length) await d.delete(managerDivisions).where(and(eq(managerDivisions.userId, userId), inArray(managerDivisions.divisionId, delDiv)));
    if (addDiv.length) await inChunks(addDiv, (part) => d.insert(managerDivisions).values(part.map((divisionId) => ({ userId, divisionId }))).onConflictDoNothing());
    if (delCli.length) await d.delete(managerClients).where(and(eq(managerClients.userId, userId), inArray(managerClients.clientId, delCli)));
    if (addCli.length) await inChunks(addCli, (part) => d.insert(managerClients).values(part.map((clientId) => ({ userId, clientId }))).onConflictDoNothing());
  }
}

// ---------------------------------------------------------------------------
// Levels.

function levelOrThrow(s: StructureState, id: string): StructureLevel {
  const l = s.levels.find((x) => x.id === id);
  if (!l) throw new StructureError("That level isn't in your structure.", 404);
  return l;
}

async function writePositions(d: DB, ids: string[]) {
  // Two passes so positions never clash midway.
  for (const [i, id] of ids.entries()) await d.update(orgLevels).set({ position: 100 + i }).where(eq(orgLevels.id, id));
  for (const [i, id] of ids.entries()) await d.update(orgLevels).set({ position: i }).where(eq(orgLevels.id, id));
}

export async function addLevel(d: DB, orgId: string, input: LevelInput): Promise<string> {
  const s = await ensureStructure(d, orgId);
  if (s.levels.length >= 8) throw new StructureError("Eight levels is the most Roster keeps.");
  if (s.levels.some((l) => l.name.toLowerCase() === input.name.toLowerCase())) throw new StructureError(`There's already a level called ${input.name}.`);
  const above = input.aboveLevelId ? levelOrThrow(s, input.aboveLevelId) : anchorLevel(s.levels, "division")!;
  const id = newId("lvl");
  await d.insert(orgLevels).values({ id, orgId, name: input.name, plural: input.plural ?? `${input.name}s`, position: 100 + s.levels.length, anchor: null, walls: false });
  const order = s.levels.map((l) => l.id);
  order.splice(order.indexOf(above.id), 0, id);
  await writePositions(d, order);
  return id;
}

export async function patchLevel(d: DB, orgId: string, id: string, input: LevelPatch): Promise<void> {
  const s = await ensureStructure(d, orgId);
  levelOrThrow(s, id);
  if (input.name && s.levels.some((l) => l.id !== id && l.name.toLowerCase() === input.name!.toLowerCase())) throw new StructureError(`There's already a level called ${input.name}.`);
  await d.update(orgLevels).set({ ...(input.name ? { name: input.name } : {}), ...(input.plural ? { plural: input.plural } : {}) }).where(and(eq(orgLevels.id, id), eq(orgLevels.orgId, orgId)));
}

export async function reorderLevels(d: DB, orgId: string, levelIds: string[]): Promise<void> {
  const s = await ensureStructure(d, orgId);
  const problem = orderProblem(s.levels, s.nodes, levelIds);
  if (problem) throw new StructureError(problem);
  await writePositions(d, levelIds);
}

/** Removes one of the company's own Levels; its groups go and whatever sat inside them moves up. Client and Division can only be renamed. */
export async function deleteLevel(d: DB, orgId: string, id: string): Promise<void> {
  const s = await ensureStructure(d, orgId);
  const l = levelOrThrow(s, id);
  if (l.anchor) throw new StructureError(`${l.plural} can be renamed but not removed: ${l.anchor === "client" ? "client logins and client pages" : "providers and chiefs"} belong to them.`);
  for (const n of s.nodes.filter((x) => x.levelId === id)) await removeNode(d, orgId, (await read(d, orgId)).tree, n.id);
  await d.delete(orgLevels).where(and(eq(orgLevels.id, id), eq(orgLevels.orgId, orgId)));
  await writePositions(d, s.levels.filter((x) => x.id !== id).map((x) => x.id));
  await syncDerived(d, orgId);
}

/** Puts the wall at this Level, or takes it away (null). */
export async function setWall(d: DB, orgId: string, levelId: string | null): Promise<void> {
  const s = await ensureStructure(d, orgId);
  if (levelId) levelOrThrow(s, levelId);
  await d.update(orgLevels).set({ walls: false }).where(eq(orgLevels.orgId, orgId));
  if (levelId) await d.update(orgLevels).set({ walls: true }).where(and(eq(orgLevels.id, levelId), eq(orgLevels.orgId, orgId)));
}

// ---------------------------------------------------------------------------
// Nodes.

function nodeOrThrow(s: StructureState, id: string): StructureNode {
  const n = s.tree.nodes.get(id);
  if (!n) throw new StructureError("That group isn't in your structure.", 404);
  return n;
}

export async function addNode(d: DB, orgId: string, input: { levelId: string; parentId?: string | null; name: string }, id?: string): Promise<string> {
  const s = await ensureStructure(d, orgId);
  const level = levelOrThrow(s, input.levelId);
  const problem = parentProblem(s.tree, { levelId: level.id }, input.parentId ?? null);
  if (problem) throw new StructureError(problem);
  const nodeId = id ?? newId(level.anchor === "client" ? "cli" : level.anchor === "division" ? "div" : "grp");
  // Anchored Levels keep their row first, so the Node's id always has one.
  if (level.anchor === "client") await d.insert(clients).values({ id: nodeId, orgId, name: input.name });
  if (level.anchor === "division") await d.insert(divisions).values({ id: nodeId, orgId, name: input.name });
  await d.insert(orgNodes).values({ id: nodeId, orgId, levelId: level.id, parentId: input.parentId ?? null, name: input.name });
  await syncDerived(d, orgId);
  return nodeId;
}

export async function patchNode(d: DB, orgId: string, id: string, input: { name?: string; parentId?: string | null; ourOwn?: boolean }): Promise<void> {
  const s = await ensureStructure(d, orgId);
  const n = nodeOrThrow(s, id);
  if (input.parentId !== undefined) {
    const problem = parentProblem(s.tree, n, input.parentId);
    if (problem) throw new StructureError(problem);
  }
  if (input.ourOwn !== undefined) await setOurOwn(d, orgId, s, id, input.ourOwn);
  await d
    .update(orgNodes)
    .set({ ...(input.name ? { name: input.name } : {}), ...(input.parentId !== undefined ? { parentId: input.parentId } : {}) })
    .where(and(eq(orgNodes.id, id), eq(orgNodes.orgId, orgId)));
  await syncDerived(d, orgId);
}

/** Moves several Nodes into one parent (null = not placed). */
export async function moveNodes(d: DB, orgId: string, ids: string[], parentId: string | null): Promise<void> {
  const s = await ensureStructure(d, orgId);
  for (const id of ids) {
    const problem = parentProblem(s.tree, nodeOrThrow(s, id), parentId);
    if (problem) throw new StructureError(problem);
  }
  if (ids.length) await inChunks(ids, (part) => d.update(orgNodes).set({ parentId }).where(and(eq(orgNodes.orgId, orgId), inArray(orgNodes.id, part))));
  await syncDerived(d, orgId);
}

/**
 * Takes a Node out of the tree: its groups and Sites move up to its parent (or are no longer
 * placed), and managers assigned to it lose it. Its own row is left to the caller.
 */
async function removeNode(d: DB, orgId: string, tree: Tree, id: string): Promise<void> {
  const n = tree.nodes.get(id);
  if (!n) return;
  const up = n.parentId && tree.nodes.has(n.parentId) ? n.parentId : null;
  await d.batch([
    d.update(orgNodes).set({ parentId: up }).where(and(eq(orgNodes.orgId, orgId), eq(orgNodes.parentId, id))),
    up ? d.update(siteNodes).set({ nodeId: up }).where(eq(siteNodes.nodeId, id)) : d.delete(siteNodes).where(eq(siteNodes.nodeId, id)),
    d.delete(managerNodes).where(eq(managerNodes.nodeId, id)),
    d.update(schema.chatChannels).set({ nodeId: null, archivedAt: new Date().toISOString() }).where(eq(schema.chatChannels.nodeId, id)),
    d.delete(orgNodes).where(eq(orgNodes.id, id)),
  ]);
}

/** Deletes a group. A Client or Division goes with its row: see deleteClientRow and deleteDivisionRow. */
export async function deleteNode(d: DB, orgId: string, id: string): Promise<void> {
  const s = await ensureStructure(d, orgId);
  const n = nodeOrThrow(s, id);
  const anchor = s.tree.levelOf.get(n.id)?.anchor;
  await removeNode(d, orgId, s.tree, id);
  if (anchor === "client") await deleteClientRow(d, orgId, id);
  if (anchor === "division") await deleteDivisionRow(d, orgId, id);
  await syncDerived(d, orgId);
}

/** A Client's own row and what hangs off it only (its coverage commitments). */
export async function deleteClientRow(d: DB, orgId: string, clientId: string): Promise<boolean> {
  const res = await d.delete(clients).where(and(eq(clients.id, clientId), eq(clients.orgId, orgId))).returning({ id: clients.id });
  if (res.length) await d.delete(schema.coverageCommitments).where(and(eq(schema.coverageCommitments.orgId, orgId), eq(schema.coverageCommitments.kind, "client"), eq(schema.coverageCommitments.targetId, clientId)));
  return res.length > 0;
}

/** A Division's own row; its Providers are no longer in a Division and its chiefs lose it. */
export async function deleteDivisionRow(d: DB, orgId: string, id: string): Promise<void> {
  // D1 doesn't enforce ON DELETE actions unless foreign keys are on, so clear links explicitly.
  await d.batch([
    d.update(providers).set({ divisionId: null }).where(and(eq(providers.divisionId, id), eq(providers.orgId, orgId))),
    d.delete(managerDivisions).where(eq(managerDivisions.divisionId, id)),
    d.delete(divisions).where(and(eq(divisions.id, id), eq(divisions.orgId, orgId))),
  ]);
}

// ---------------------------------------------------------------------------
// Sites and managers.

export async function setSiteNodes(d: DB, orgId: string, siteIds: string[], nodeId: string | null): Promise<void> {
  const s = await ensureStructure(d, orgId);
  if (nodeId) nodeOrThrow(s, nodeId);
  if (siteIds.length) {
    const known = await d.select({ id: schema.sites.id }).from(schema.sites).where(and(eq(schema.sites.orgId, orgId), inArray(schema.sites.id, siteIds)));
    if (known.length !== new Set(siteIds).size) throw new StructureError("That site isn't in your org.", 404);
  }
  await inChunks([...new Set(siteIds)], async (part) => {
    await d.delete(siteNodes).where(and(eq(siteNodes.orgId, orgId), inArray(siteNodes.siteId, part)));
    if (nodeId) await d.insert(siteNodes).values(part.map((siteId) => ({ siteId, nodeId, orgId })));
  });
  await syncDerived(d, orgId);
}

/**
 * Sets a manager's Nodes. With `only`, replaces just their Nodes at that anchored Level (the
 * Team page sets Divisions, the Clients page sets a Senior Chief's Clients) and keeps the rest.
 */
export async function setManagerNodes(d: DB, orgId: string, userId: string, nodeIds: string[], only?: "client" | "division"): Promise<void> {
  const s = await ensureStructure(d, orgId);
  for (const id of nodeIds) nodeOrThrow(s, id);
  const keep = only ? s.managerNodes.filter((m) => m.userId === userId && s.tree.levelOf.get(m.nodeId)?.anchor !== only).map((m) => m.nodeId) : [];
  const want = [...new Set([...keep, ...nodeIds])];
  await d.delete(managerNodes).where(and(eq(managerNodes.userId, userId), eq(managerNodes.orgId, orgId)));
  if (want.length) await inChunks(want, (part) => d.insert(managerNodes).values(part.map((nodeId) => ({ userId, nodeId, orgId }))));
  await syncDerived(d, orgId);
}

/** Takes away a manager's Nodes (when they leave the team, or an access review removes them). */
export async function clearManagerNodes(d: DB, orgId: string, userId: string, nodeIds?: string[]): Promise<void> {
  await ensureStructure(d, orgId);
  await d.delete(managerNodes).where(and(eq(managerNodes.userId, userId), eq(managerNodes.orgId, orgId), ...(nodeIds ? [inArray(managerNodes.nodeId, nodeIds.length ? nodeIds : ["-"])] : [])));
  await syncDerived(d, orgId);
}

/** Adds Nodes to a manager (handover). */
export async function addManagerNodes(d: DB, orgId: string, userId: string, nodeIds: string[]): Promise<void> {
  const s = await ensureStructure(d, orgId);
  const ok = nodeIds.filter((id) => s.tree.nodes.has(id));
  if (ok.length) await inChunks(ok, (part) => d.insert(managerNodes).values(part.map((nodeId) => ({ userId, nodeId, orgId }))).onConflictDoNothing());
  await syncDerived(d, orgId);
}

// ---------------------------------------------------------------------------
// Companies with or without clients (multi-company M7, docs/adr/0070). The Client level is
// optional: a company has clients exactly when it has a Client level. It can add the level later
// (its groups go under an "Our own" client so nobody is walled apart by surprise) or remove it
// (only when that wouldn't mix real clients' workers together).

/** Whether the company has a Client level: one light query, for /api/me and reports. */
export async function orgHasClientLevel(d: DB, orgId: string): Promise<boolean> {
  const levels = await d.select({ id: orgLevels.id, anchor: orgLevels.anchor }).from(orgLevels).where(eq(orgLevels.orgId, orgId));
  // No Levels yet = the default shape, which has clients.
  return !levels.length || levels.some((l) => l.anchor === "client");
}

/** Marks a Client "Our own" or a real client again. An "Our own" client has no client logins. */
async function setOurOwn(d: DB, orgId: string, s: StructureState, id: string, on: boolean): Promise<void> {
  const level = s.tree.levelOf.get(id);
  if (level?.anchor !== "client") throw new StructureError(`Only a ${anchorLevel(s.levels, "client")?.name.toLowerCase() ?? "client"} can be marked Our own.`);
  if (on) {
    const logins = await d
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.orgId, orgId), eq(users.clientId, id), eq(users.role, "client"), isNull(users.removedAt)));
    if (logins.length) throw new StructureError(`Remove its ${logins.length} client login${logins.length === 1 ? "" : "s"} first: your own locations don't get client logins.`);
  }
  await d.update(clients).set({ internal: on }).where(and(eq(clients.id, id), eq(clients.orgId, orgId)));
}

async function clientRows(d: DB, orgId: string) {
  return d.select({ id: clients.id, name: clients.name, internal: clients.internal }).from(clients).where(eq(clients.orgId, orgId));
}

/** What removing the Client level would do, and why it can't happen yet. */
export async function clientLevelImpact(d: DB, orgId: string, state?: StructureState): Promise<ClientLevelImpact> {
  const s = state ?? (await ensureStructure(d, orgId));
  const level = anchorLevel(s.levels, "client");
  const cl = (await clientRows(d, orgId)).sort((a, b) => a.name.localeCompare(b.name));
  if (!level) return { hasClientLevel: false, problem: null, clients: [], logins: [], movingUp: 0 };
  const logins = cl.length
    ? await d
        .select({ userId: users.id, name: users.name, email: users.email, clientId: users.clientId })
        .from(users)
        .where(and(eq(users.orgId, orgId), eq(users.role, "client"), isNull(users.removedAt), inArray(users.clientId, cl.map((c) => c.id))))
    : [];
  const name = new Map(cl.map((c) => [c.id, c.name]));
  const clientNodes = s.nodes.filter((n) => n.levelId === level.id);
  return {
    hasClientLevel: true,
    problem: removeClientLevelProblem(cl, { one: level.name.toLowerCase(), many: level.plural.toLowerCase() }),
    clients: cl,
    logins: logins.map((l) => ({ userId: l.userId, name: l.name, email: l.email, clientName: name.get(l.clientId ?? "") ?? "" })).sort((a, b) => a.name.localeCompare(b.name)),
    movingUp: clientNodes.reduce((n, c) => n + (s.tree.children.get(c.id)?.length ?? 0), 0),
  };
}

/**
 * Stops using clients: the Client level goes, with its clients (whatever sat inside moves up),
 * their client logins (removed and signed out) and the wall if it sat at Client. Refused while
 * that would mix two real clients' workers together. Returns the logins removed.
 */
export async function removeClientLevel(d: DB, orgId: string): Promise<{ loginsRemoved: number }> {
  const s = await ensureStructure(d, orgId);
  const level = anchorLevel(s.levels, "client");
  if (!level) return { loginsRemoved: 0 };
  const impact = await clientLevelImpact(d, orgId, s);
  if (impact.problem) throw new StructureError(impact.problem);
  const loginIds = impact.logins.map((l) => l.userId);
  if (loginIds.length) {
    await inChunks(loginIds, (part) =>
      d.batch([d.delete(schema.sessions).where(inArray(schema.sessions.userId, part)), d.update(users).set({ removedAt: new Date().toISOString() }).where(and(eq(users.orgId, orgId), inArray(users.id, part)))]),
    );
  }
  for (const n of s.nodes.filter((x) => x.levelId === level.id)) await removeNode(d, orgId, (await read(d, orgId)).tree, n.id);
  // Every client row goes, also any not in the tree, so the company is left with none.
  for (const c of impact.clients) await deleteClientRow(d, orgId, c.id);
  // syncDerived clears manager_clients: with no Client level, nobody is assigned clients.
  await d.delete(orgLevels).where(and(eq(orgLevels.id, level.id), eq(orgLevels.orgId, orgId)));
  await writePositions(d, s.levels.filter((x) => x.id !== level.id).map((x) => x.id));
  await syncDerived(d, orgId);
  return { loginsRemoved: loginIds.length };
}

/**
 * Starts using clients: a Client level goes on top. Everything already at the top of the
 * structure moves under one new "Our own" client, so the company's own people stay together and
 * nobody is walled apart by surprise. The wall stays where it was (none, for an in-house
 * company) until a senior manager moves it, with the usual impact preview.
 */
export async function addClientLevel(d: DB, orgId: string, input: { name?: string; plural?: string } = {}): Promise<{ levelId: string; ourOwnId: string | null }> {
  const s = await ensureStructure(d, orgId);
  if (anchorLevel(s.levels, "client")) throw new StructureError("Your structure already has a client level.");
  if (s.levels.length >= 8) throw new StructureError("Eight levels is the most Roster keeps.");
  const name = input.name ?? "Client";
  if (s.levels.some((l) => l.name.toLowerCase() === name.toLowerCase())) throw new StructureError(`There's already a level called ${name}.`);
  const levelId = newId("lvl");
  await d.insert(orgLevels).values({ id: levelId, orgId, name, plural: input.plural ?? `${name}s`, position: 100 + s.levels.length, anchor: "client", walls: false });
  await writePositions(d, [levelId, ...s.levels.map((l) => l.id)]);
  const top = s.tree.children.get(null) ?? [];
  let ourOwnId: string | null = null;
  if (top.length) {
    ourOwnId = newId("cli");
    await d.insert(clients).values({ id: ourOwnId, orgId, name: OUR_OWN_NAME, internal: true });
    await d.insert(orgNodes).values({ id: ourOwnId, orgId, levelId, parentId: null, name: OUR_OWN_NAME });
    await inChunks(top.map((n) => n.id), (part) => d.update(orgNodes).set({ parentId: ourOwnId }).where(and(eq(orgNodes.orgId, orgId), inArray(orgNodes.id, part))));
  }
  await syncDerived(d, orgId);
  return { levelId, ourOwnId };
}

/**
 * The starting shape for "Who do you schedule staff for?" (M4 setup), before the company has
 * built anything: clients = Client > Division walled by Client (ScribeAmerica's); own = Division
 * only, no wall; both = Client > Division walled by Client, with an "Our own" client made.
 */
export async function applyStartingShape(d: DB, orgId: string, mode: ClientMode): Promise<void> {
  let s = await ensureStructure(d, orgId);
  const cl = await clientRows(d, orgId);
  // Only "Our own" clients with nothing inside may exist yet (left by an earlier answer).
  const blank = s.nodes.every((n) => s.tree.levelOf.get(n.id)?.anchor === "client" && cl.find((c) => c.id === n.id)?.internal && !(s.tree.children.get(n.id) ?? []).length && !s.siteNodes.some((x) => x.nodeId === n.id));
  if (!blank) throw new StructureError("Your structure already has groups. Change it in Settings, Structure.");
  for (const c of cl) {
    if (mode === "both") continue;
    await removeNode(d, orgId, (await read(d, orgId)).tree, c.id);
    await deleteClientRow(d, orgId, c.id);
  }
  if (mode === "own") {
    await removeClientLevel(d, orgId);
    await setWall(d, orgId, null);
    return;
  }
  s = await ensureStructure(d, orgId);
  let level = anchorLevel(s.levels, "client");
  if (!level) {
    await addClientLevel(d, orgId);
    s = await ensureStructure(d, orgId);
    level = anchorLevel(s.levels, "client")!;
  }
  await setWall(d, orgId, level.id);
  if (mode === "both" && !cl.some((c) => c.internal)) {
    const id = newId("cli");
    await d.insert(clients).values({ id, orgId, name: OUR_OWN_NAME, internal: true });
    await d.insert(orgNodes).values({ id, orgId, levelId: level.id, parentId: null, name: OUR_OWN_NAME });
  }
  await syncDerived(d, orgId);
}
