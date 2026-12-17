/**
 * Follows (OPE5, docs/adr/0026): a Scribe follows Providers and Sites. Followers hear about
 * their Open Shifts further ahead and with "You follow" in the title; a Scribe can also choose
 * to hear only about the ones they follow. Eligibility rules still apply (notifyOpenShift).
 */
import { and, asc, eq, or } from "drizzle-orm";
import { siteInClientScope, type FollowInput, type FollowState, type OpenShiftAlerts } from "@scribe-ops/shared";
import { clientsOfScribes, loadWall } from "../clients/wall";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

const f = schema.scribeFollows;

export async function followState(env: Bindings, orgId: string, scribeId: string): Promise<FollowState> {
  const d = db(env.DB);
  const [me, rows, providers, sites] = await Promise.all([
    d.select({ alerts: schema.scribes.openShiftAlerts }).from(schema.scribes).where(and(eq(schema.scribes.id, scribeId), eq(schema.scribes.orgId, orgId))).get(),
    d.select({ kind: f.kind, targetId: f.targetId }).from(f).where(and(eq(f.orgId, orgId), eq(f.scribeId, scribeId))),
    d.select({ id: schema.providers.id, name: schema.providers.name, divisionId: schema.providers.divisionId }).from(schema.providers).where(eq(schema.providers.orgId, orgId)).orderBy(asc(schema.providers.name)),
    d.select({ id: schema.sites.id, name: schema.sites.name }).from(schema.sites).where(eq(schema.sites.orgId, orgId)).orderBy(asc(schema.sites.name)),
  ]);
  // The client wall (docs/adr/0035): only Providers and Sites of my own Clients (or not placed in one).
  const wall = await loadWall(d, orgId);
  const mine = wall.on ? ((await clientsOfScribes(d, orgId, wall, [scribeId])).get(scribeId) ?? []) : "all";
  const okProviders = providers.filter((p) => siteInClientScope(p.divisionId ? wall.divisionClient.get(p.divisionId) : null, mine)).map(({ id, name }) => ({ id, name }));
  const okSites = sites.filter((x) => siteInClientScope(wall.siteClient.get(x.id), mine));
  const nameOf = (kind: string, id: string) => (kind === "provider" ? providers : sites).find((x) => x.id === id)?.name;
  return {
    alerts: me?.alerts ?? "all",
    follows: rows.flatMap((r) => {
      const name = nameOf(r.kind, r.targetId);
      return name ? [{ kind: r.kind, targetId: r.targetId, name }] : [];
    }),
    options: { providers: okProviders, sites: okSites },
  };
}

/** Follow or unfollow; false when the Provider or Site isn't in the org. */
export async function setFollow(env: Bindings, orgId: string, scribeId: string, input: FollowInput): Promise<boolean> {
  const d = db(env.DB);
  const table = input.kind === "provider" ? schema.providers : schema.sites;
  const exists = await d.select({ id: table.id }).from(table).where(and(eq(table.id, input.targetId), eq(table.orgId, orgId))).get();
  if (!exists) return false;
  if (input.on) await d.insert(f).values({ orgId, scribeId, kind: input.kind, targetId: input.targetId }).onConflictDoNothing();
  else await d.delete(f).where(and(eq(f.orgId, orgId), eq(f.scribeId, scribeId), eq(f.kind, input.kind), eq(f.targetId, input.targetId)));
  return true;
}

export async function setAlerts(env: Bindings, orgId: string, scribeId: string, alerts: OpenShiftAlerts): Promise<void> {
  await db(env.DB).update(schema.scribes).set({ openShiftAlerts: alerts }).where(and(eq(schema.scribes.id, scribeId), eq(schema.scribes.orgId, orgId)));
}

/** Scribes who follow this Provider or this Site. */
export async function followersOf(env: Bindings, orgId: string, providerId: string, siteId: string): Promise<Set<string>> {
  const rows = await db(env.DB)
    .select({ scribeId: f.scribeId })
    .from(f)
    .where(and(eq(f.orgId, orgId), or(and(eq(f.kind, "provider"), eq(f.targetId, providerId)), and(eq(f.kind, "site"), eq(f.targetId, siteId)))));
  return new Set(rows.map((r) => r.scribeId));
}

/** What a Scribe follows among these Providers and Sites, for the Pick up list. */
export async function myFollows(env: Bindings, orgId: string, scribeId: string): Promise<{ providers: Set<string>; sites: Set<string> }> {
  const rows = await db(env.DB).select({ kind: f.kind, targetId: f.targetId }).from(f).where(and(eq(f.orgId, orgId), eq(f.scribeId, scribeId)));
  return {
    providers: new Set(rows.filter((r) => r.kind === "provider").map((r) => r.targetId)),
    sites: new Set(rows.filter((r) => r.kind === "site").map((r) => r.targetId)),
  };
}
