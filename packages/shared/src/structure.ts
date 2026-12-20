/**
 * Org structure (docs/adr/0056). Each company builds its own shape: an ordered list of Levels
 * (top first, e.g. Client > Region > Division) and a tree of Nodes, one per named group at a
 * Level. Ale, 2026-12-19: customers build any org structure, with their own levels, and pick
 * which level walls workers apart, or no wall.
 *
 * - Two Levels are anchored, because the rest of Roster hangs off them:
 *   - the Division level (always the lowest): Providers, Chief Scribes and Home Divisions attach
 *     to its Nodes, which are the rows of `divisions` (same id);
 *   - the Client level (optional, at most one): its Nodes are the rows of `clients` (same id), so
 *     client logins, client pages and reports keep working.
 *   Any other Level is the company's own (a Region, a Health system...).
 * - A Node's parent is at a higher Level, not necessarily the one just above, so a new Level can
 *   be added without placing every Node in it. No parent = not placed yet.
 * - A Site attaches to one Node at any Level, or none (open to everyone, as today).
 * - The wall (generalizing the client wall, docs/adr/0035) sits at one Level or none. Two
 *   workers in different Nodes of that Level never meet. Nothing is walled until that Level has
 *   a Node. A Site attached above the wall Level is shared by the groups under it, so open.
 * - Managers are assigned to Nodes; a Chief Scribe assigned to a Node runs every Division under it.
 *
 * ScribeAmerica's Clients > Divisions with the wall at Client is the default, so nothing changes
 * for them. Pure rules, shared by the API and the web app.
 */
import { z } from "zod";

export const LEVEL_ANCHORS = ["client", "division"] as const;
export type LevelAnchor = (typeof LEVEL_ANCHORS)[number];

export interface StructureLevel {
  id: string;
  name: string;
  plural: string;
  /** 0 = top. Unique within the org; the Division level has the highest. */
  position: number;
  anchor: LevelAnchor | null;
  /** The Level that walls workers apart; at most one. */
  walls: boolean;
}

export interface StructureNode {
  id: string;
  levelId: string;
  parentId: string | null;
  name: string;
}

/** The shape every org starts with (and ScribeAmerica keeps): Clients > Divisions, walled by Client. */
export const DEFAULT_LEVELS: readonly Omit<StructureLevel, "id">[] = [
  { name: "Client", plural: "Clients", position: 0, anchor: "client", walls: true },
  { name: "Division", plural: "Divisions", position: 1, anchor: "division", walls: false },
];

export interface Tree {
  levels: StructureLevel[];
  nodes: Map<string, StructureNode>;
  levelOf: Map<string, StructureLevel>;
  children: Map<string | null, StructureNode[]>;
}

export function buildTree(levels: readonly StructureLevel[], nodes: readonly StructureNode[]): Tree {
  const sorted = [...levels].sort((a, b) => a.position - b.position);
  const byId = new Map(sorted.map((l) => [l.id, l]));
  const map = new Map(nodes.map((n) => [n.id, n]));
  const children = new Map<string | null, StructureNode[]>();
  for (const n of nodes) {
    const p = n.parentId && map.has(n.parentId) ? n.parentId : null;
    (children.get(p) ?? children.set(p, []).get(p)!).push(n);
  }
  for (const list of children.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  const levelOf = new Map<string, StructureLevel>();
  for (const n of nodes) {
    const l = byId.get(n.levelId);
    if (l) levelOf.set(n.id, l);
  }
  return { levels: sorted, nodes: map, levelOf, children };
}

/** The Node and its ancestors, nearest first. Stops on a loop. */
export function ancestorsOf(tree: Tree, nodeId: string): StructureNode[] {
  const out: StructureNode[] = [];
  const seen = new Set<string>();
  let n = tree.nodes.get(nodeId);
  while (n && !seen.has(n.id)) {
    out.push(n);
    seen.add(n.id);
    n = n.parentId ? tree.nodes.get(n.parentId) : undefined;
  }
  return out;
}

/** The Node and everything under it. */
export function subtreeOf(tree: Tree, nodeId: string): StructureNode[] {
  const root = tree.nodes.get(nodeId);
  if (!root) return [];
  const out: StructureNode[] = [];
  const seen = new Set<string>();
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    out.push(n);
    stack.push(...(tree.children.get(n.id) ?? []));
  }
  return out;
}

/** The Node at this Level that holds `nodeId` (itself or an ancestor); null when it sits above that Level or isn't placed under one. */
export function ancestorAt(tree: Tree, nodeId: string, levelId: string): string | null {
  return ancestorsOf(tree, nodeId).find((n) => n.levelId === levelId)?.id ?? null;
}

/** The Nodes at this Level that `nodeId` reaches: its ancestor there, or every one under it. */
export function reachAt(tree: Tree, nodeId: string, levelId: string): string[] {
  const up = ancestorAt(tree, nodeId, levelId);
  if (up) return [up];
  return subtreeOf(tree, nodeId).filter((n) => n.levelId === levelId).map((n) => n.id);
}

export const anchorLevel = (levels: readonly StructureLevel[], anchor: LevelAnchor) => levels.find((l) => l.anchor === anchor) ?? null;
export const wallLevel = (levels: readonly StructureLevel[]) => levels.find((l) => l.walls) ?? null;

/** Why a Node can't have this parent, or null when it can. */
export function parentProblem(tree: Tree, node: { id?: string; levelId: string }, parentId: string | null): string | null {
  if (!parentId) return null;
  const parent = tree.nodes.get(parentId);
  const pl = parent && tree.levelOf.get(parent.id);
  const nl = tree.levels.find((l) => l.id === node.levelId);
  if (!parent || !pl || !nl) return "That group isn't in your structure.";
  if (pl.position >= nl.position) return `A ${nl.name.toLowerCase()} can only sit inside a level above it.`;
  if (node.id && ancestorsOf(tree, parentId).some((a) => a.id === node.id)) return "A group can't sit inside itself.";
  return null;
}

/**
 * Why this order of Levels (ids, top first) can't be used, or null. The Division level stays at
 * the bottom, and every Node's parent must still be at a higher Level.
 */
export function orderProblem(levels: readonly StructureLevel[], nodes: readonly StructureNode[], order: readonly string[]): string | null {
  if (order.length !== levels.length || new Set(order).size !== order.length || !order.every((id) => levels.some((l) => l.id === id))) {
    return "List every level once.";
  }
  const div = anchorLevel(levels, "division");
  if (div && order[order.length - 1] !== div.id) return `${div.plural} stay at the bottom: providers and chiefs belong to them.`;
  const pos = new Map(order.map((id, i) => [id, i]));
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    const p = n.parentId ? byId.get(n.parentId) : undefined;
    if (p && pos.get(p.levelId)! >= pos.get(n.levelId)!) {
      return `${n.name} sits inside ${p.name}, so its level has to stay below. Move it first.`;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// API shapes.

const Name = z.string().trim().min(1).max(80);

export const LevelInput = z.object({
  name: Name,
  plural: Name.optional(),
  /** Put the new Level just above this one; default just above the Division level. */
  aboveLevelId: z.string().min(1).optional(),
});
export type LevelInput = z.infer<typeof LevelInput>;

export const LevelPatch = z.object({ name: Name.optional(), plural: Name.optional() });
export type LevelPatch = z.infer<typeof LevelPatch>;

export const LevelOrderInput = z.object({ levelIds: z.array(z.string().min(1)).min(1).max(12) });
export type LevelOrderInput = z.infer<typeof LevelOrderInput>;

/** PUT /structure/wall: the Level that walls workers apart, or null for no wall. */
export const WallInput = z.object({ levelId: z.string().min(1).nullable() });
export type WallInput = z.infer<typeof WallInput>;

export const NodeInput = z.object({ levelId: z.string().min(1), parentId: z.string().min(1).nullable().optional(), name: Name });
export type NodeInput = z.infer<typeof NodeInput>;

export const NodePatch = z.object({ name: Name.optional(), parentId: z.string().min(1).nullable().optional() });
export type NodePatch = z.infer<typeof NodePatch>;

/** PUT /structure/sites/:id: the Node a Site belongs to, or null (open to everyone). */
export const SiteNodeInput = z.object({ nodeId: z.string().min(1).nullable() });
export type SiteNodeInput = z.infer<typeof SiteNodeInput>;

/** PUT /structure/managers/:userId: the Nodes a manager is assigned to. */
export const ManagerNodesInput = z.object({ nodeIds: z.array(z.string().min(1)).max(200) });
export type ManagerNodesInput = z.infer<typeof ManagerNodesInput>;

export interface StructureNodeView extends StructureNode {
  /** Sites attached to this Node itself. */
  siteIds: string[];
  /** Division Nodes only: how many Providers. */
  providerCount: number;
}

export interface StructurePage {
  levels: StructureLevel[];
  nodes: StructureNodeView[];
  sites: { id: string; name: string; nodeId: string | null }[];
  managers: { userId: string; name: string; role: string; roleName?: string; nodeIds: string[] }[];
  /** Change levels, groups and Sites (structure permission, every Client in view; docs/adr/0065). */
  canEdit: boolean;
  /** Assign managers to groups (team permission, every Client in view). Optional for older API responses. */
  canAssign?: boolean;
  /** Move the wall (senior managers who see every Client: it decides who sees whom). */
  canMoveWall: boolean;
  /** Only someone with top access (the Senior Account Manager by default) assigns Senior Chief Scribes (docs/adr/0035, 0065). */
  isAccountManager: boolean;
}
