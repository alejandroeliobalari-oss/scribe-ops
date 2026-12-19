/**
 * The client wall, server side (docs/adr/0035). Rules live in @scribe-ops/shared/client-wall;
 * this file loads the facts (which Client each Site, Division and Scribe belongs to) and answers
 * "may this person see that Site / Scribe" for routes, chat and notifications.
 */
import { and, eq, gte, inArray, isNull, or } from "drizzle-orm";
import {
  clientScopeFor,
  isManager,
  isOutsideLogin,
  scribeClientIds,
  scribeInClientScope,
  siteInClientScope,
  type ClientScope,
  type Role,
} from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import type { SessionUser } from "../env";

export interface Wall {
  /** False while the org has no Clients: nothing is walled. */
  on: boolean;
  siteClient: Map<string, string>;
  divisionClient: Map<string, string>;
}

/** Which Client each Site and Division is in. Three small reads. */
export async function loadWall(d: DB, orgId: string): Promise<Wall> {
  const [clients, sites, divisions] = await Promise.all([
    d.select({ id: schema.clients.id }).from(schema.clients).where(eq(schema.clients.orgId, orgId)).limit(1),
    d.select({ siteId: schema.clientSites.siteId, clientId: schema.clientSites.clientId }).from(schema.clientSites).where(eq(schema.clientSites.orgId, orgId)),
    d.select({ id: schema.divisions.id, clientId: schema.divisions.clientId }).from(schema.divisions).where(eq(schema.divisions.orgId, orgId)),
  ]);
  return {
    on: clients.length > 0,
    siteClient: new Map(sites.map((s) => [s.siteId, s.clientId])),
    divisionClient: new Map(divisions.flatMap((v) => (v.clientId ? [[v.id, v.clientId] as const] : []))),
  };
}

/**
 * Each Scribe's Clients: from their Home Divisions, the Sites they are trained for, and the
 * Providers they are assigned to (current Weekly Patterns: the Provider's Division's Client and
 * the pattern's Site's Client). Ale, 2026-12-17: scribes are assigned to one or more Providers
 * across Divisions. `ids` null = every Scribe in the org.
 */
export async function clientsOfScribes(d: DB, orgId: string, wall: Wall, ids: string[] | null): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (ids && !ids.length) return out;
  const scribeIds =
    ids ?? (await d.select({ id: schema.scribes.id }).from(schema.scribes).where(eq(schema.scribes.orgId, orgId))).map((r) => r.id);
  if (!scribeIds.length) return out;
  const homes: { scribeId: string; id: string }[] = [];
  const trained: { scribeId: string; id: string }[] = [];
  const assigned: { scribeId: string | null; divisionId: string | null; siteId: string }[] = [];
  const today = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < scribeIds.length; i += 90) {
    const part = scribeIds.slice(i, i + 90);
    const [h, t, a] = await Promise.all([
      d.select({ scribeId: schema.scribeDivisions.scribeId, id: schema.scribeDivisions.divisionId }).from(schema.scribeDivisions).where(inArray(schema.scribeDivisions.scribeId, part)),
      d.select({ scribeId: schema.siteTrainings.scribeId, id: schema.siteTrainings.siteId }).from(schema.siteTrainings).where(inArray(schema.siteTrainings.scribeId, part)),
      d
        .select({ scribeId: schema.weeklyPatterns.scribeId, divisionId: schema.providers.divisionId, siteId: schema.weeklyPatterns.siteId })
        .from(schema.weeklyPatterns)
        .innerJoin(schema.providers, eq(schema.providers.id, schema.weeklyPatterns.providerId))
        .where(
          and(
            eq(schema.weeklyPatterns.orgId, orgId),
            inArray(schema.weeklyPatterns.scribeId, part),
            or(isNull(schema.weeklyPatterns.validUntil), gte(schema.weeklyPatterns.validUntil, today)),
          ),
        ),
    ]);
    homes.push(...h);
    trained.push(...t);
    assigned.push(...a);
  }
  const byScribe = new Map<string, { div: (string | null)[]; site: (string | null)[] }>();
  const at = (id: string) => byScribe.get(id) ?? byScribe.set(id, { div: [], site: [] }).get(id)!;
  for (const h of homes) at(h.scribeId).div.push(wall.divisionClient.get(h.id) ?? null);
  for (const t of trained) at(t.scribeId).site.push(wall.siteClient.get(t.id) ?? null);
  for (const a of assigned) {
    if (!a.scribeId) continue;
    at(a.scribeId).div.push(a.divisionId ? (wall.divisionClient.get(a.divisionId) ?? null) : null);
    at(a.scribeId).site.push(wall.siteClient.get(a.siteId) ?? null);
  }
  for (const id of scribeIds) {
    const b = byScribe.get(id);
    out.set(id, b ? scribeClientIds(b.div, b.site) : []);
  }
  return out;
}

/** The Clients this person sees. */
export async function clientScopeOf(d: DB, u: Pick<SessionUser, "orgId" | "role" | "divisionIds" | "scribeId" | "clientIds">, wall?: Wall): Promise<ClientScope> {
  const w = wall ?? (await loadWall(d, u.orgId));
  if (u.role === "senior_chief" && u.clientIds?.length) return w.on ? [...u.clientIds] : "all";
  const mine = u.scribeId && !isManager(u.role) ? ((await clientsOfScribes(d, u.orgId, w, [u.scribeId])).get(u.scribeId) ?? []) : [];
  return clientScopeFor({
    wallOn: w.on,
    role: u.role,
    managedDivisionClientIds: (u.divisionIds ?? []).map((id) => w.divisionClient.get(id) ?? null),
    scribeClientIds: mine,
  });
}

/** Whether this person sees the Site (and its Shifts). */
export async function siteVisible(d: DB, u: SessionUser, siteId: string, wall?: Wall): Promise<boolean> {
  const w = wall ?? (await loadWall(d, u.orgId));
  return siteInClientScope(w.siteClient.get(siteId), await clientScopeOf(d, u, w));
}

/** The Site ids this person sees: "all", or a set. */
export async function visibleSiteIds(d: DB, u: SessionUser): Promise<"all" | Set<string>> {
  const w = await loadWall(d, u.orgId);
  const scope = await clientScopeOf(d, u, w);
  if (scope === "all") return "all";
  const sites = await d.select({ id: schema.sites.id }).from(schema.sites).where(eq(schema.sites.orgId, u.orgId));
  return new Set(sites.filter((s) => siteInClientScope(w.siteClient.get(s.id), scope)).map((s) => s.id));
}

/**
 * The Scribes this person sees: "all", or a set.
 * - Senior Account Manager, and a Senior Chief Scribe with no Clients assigned: everyone.
 * - A Senior Chief Scribe with Clients: Scribes in those Clients, and Scribes not placed in any Client yet.
 * - A Chief Scribe: only Scribes in their own Divisions: Home Division there, or assigned to one
 *   of its Providers on a current Weekly Pattern (Ale, 2026-12-17).
 * - A Scribe: themselves and Scribes who share a Client with them (everyone while the org has no Clients).
 */
export async function visibleScribeIds(d: DB, u: SessionUser): Promise<"all" | Set<string>> {
  if (u.role === "chief_scribe") {
    const mine = u.divisionIds ?? [];
    if (!mine.length) return new Set();
    const today = new Date().toISOString().slice(0, 10);
    const [homes, assigned] = await Promise.all([
      d
        .select({ id: schema.scribeDivisions.scribeId })
        .from(schema.scribeDivisions)
        .innerJoin(schema.scribes, eq(schema.scribes.id, schema.scribeDivisions.scribeId))
        .where(and(eq(schema.scribes.orgId, u.orgId), inArray(schema.scribeDivisions.divisionId, mine))),
      // Scribes assigned to a Provider in my Divisions, whatever their Home Division (Ale, 2026-12-17).
      d
        .select({ id: schema.weeklyPatterns.scribeId })
        .from(schema.weeklyPatterns)
        .innerJoin(schema.providers, eq(schema.providers.id, schema.weeklyPatterns.providerId))
        .where(
          and(
            eq(schema.weeklyPatterns.orgId, u.orgId),
            inArray(schema.providers.divisionId, mine),
            or(isNull(schema.weeklyPatterns.validUntil), gte(schema.weeklyPatterns.validUntil, today)),
          ),
        ),
    ]);
    return new Set([...homes, ...assigned].flatMap((r) => (r.id ? [r.id] : [])));
  }
  const w = await loadWall(d, u.orgId);
  const scope = await clientScopeOf(d, u, w);
  if (scope === "all") return "all";
  const all = await clientsOfScribes(d, u.orgId, w, null);
  const manager = isManager(u.role);
  const out = new Set<string>();
  for (const [id, clients] of all) if (id === u.scribeId || scribeInClientScope(clients, scope, manager)) out.add(id);
  return out;
}

/** Which active Scribes (with a sign-in) an Open Shift at this Site may go to: "all" or a set of Scribe ids. */
export async function scribesForSite(d: DB, orgId: string, siteId: string): Promise<"all" | Set<string>> {
  const w = await loadWall(d, orgId);
  const client = w.siteClient.get(siteId);
  if (!w.on || !client) return "all";
  const all = await clientsOfScribes(d, orgId, w, null);
  return new Set([...all].filter(([, c]) => c.includes(client)).map(([id]) => id));
}


/** Each manager's Clients: "all" (Senior Account Manager, unlimited Senior Chief) or a list. */
export async function managerClientScopes(
  d: DB,
  wall: Wall,
  managers: { id: string; role: string }[],
): Promise<Map<string, ClientScope>> {
  const out = new Map<string, ClientScope>();
  if (!managers.length) return out;
  const ids = managers.map((m) => m.id);
  const divs: { userId: string; divisionId: string }[] = [];
  const assigned: { userId: string; clientId: string }[] = [];
  for (let i = 0; i < ids.length; i += 90) {
    const part = ids.slice(i, i + 90);
    const [a, b] = await Promise.all([
      d.select().from(schema.managerDivisions).where(inArray(schema.managerDivisions.userId, part)),
      d.select().from(schema.managerClients).where(inArray(schema.managerClients.userId, part)),
    ]);
    divs.push(...a);
    assigned.push(...b);
  }
  for (const m of managers) {
    if (!wall.on || m.role === "account_manager") out.set(m.id, "all");
    else if (m.role === "senior_chief") {
      const mine = assigned.filter((r) => r.userId === m.id).map((r) => r.clientId);
      out.set(m.id, mine.length ? mine : "all");
    } else {
      const mine = divs.filter((r) => r.userId === m.id).flatMap((r) => wall.divisionClient.get(r.divisionId) ?? []);
      out.set(m.id, [...new Set(mine)]);
    }
  }
  return out;
}

/**
 * Who of these people the viewer may meet in chat (direct messages, the people picker). Managers
 * meet every manager; a Scribe meets managers who look after one of their Clients and Scribes
 * who share one; a manager meets the Scribes they can see (visibleScribeIds).
 */
export async function meetable<P extends { userId: string; role: string; scribeId: string | null }>(d: DB, u: SessionUser, all: P[]): Promise<P[]> {
  // Client logins (docs/adr/0036) never meet anyone in chat, either way.
  if (isOutsideLogin(u.role)) return [];
  const list = all.filter((p) => !isOutsideLogin(p.role as Role));
  const viewerManager = isManager(u.role);
  if (viewerManager) {
    const scribes = await visibleScribeIds(d, u);
    if (scribes === "all") return list;
    return list.filter((p) => p.role !== "scribe" || (!!p.scribeId && scribes.has(p.scribeId)));
  }
  const wall = await loadWall(d, u.orgId);
  if (!wall.on) return list;
  const mine = await clientScopeOf(d, u, wall);
  if (mine === "all") return list;
  const scribeIds = list.flatMap((p) => (p.role === "scribe" && p.scribeId ? [p.scribeId] : []));
  const [ofScribes, ofManagers] = await Promise.all([
    clientsOfScribes(d, u.orgId, wall, scribeIds),
    managerClientScopes(d, wall, list.filter((p) => p.role !== "scribe").map((p) => ({ id: p.userId, role: p.role }))),
  ]);
  return list.filter((p) => {
    if (p.role === "scribe") return !!p.scribeId && (ofScribes.get(p.scribeId) ?? []).some((c) => mine.includes(c));
    const theirs = ofManagers.get(p.userId) ?? [];
    return theirs === "all" || theirs.some((c) => mine.includes(c));
  });
}
