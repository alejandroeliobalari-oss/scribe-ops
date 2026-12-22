/**
 * What a Client covers, and the upcoming coverage view (CLI1), docs/adr/0046. A Client's Shifts
 * are the Shifts at its Sites plus the Shifts of Providers in its Divisions (docs/adr/0036).
 * Only Provider and Site names and counts leave this module: never a Scribe.
 */
import { and, asc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { buildUpcoming, upcomingDays, type ClientPickLists, type ClientUpcoming } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { dateIn } from "../assistant/util";
import { shiftFacts } from "../client-reports/load";
import { orgZone } from "../org-zone";

const { clients, clientSites, divisions, providers, providerSites, sites, shifts } = schema;

export interface ClientReach {
  client: { id: string; name: string };
  siteIds: string[];
  divisionIds: string[];
  /** Shifts that count for this Client, for shiftFacts(). */
  shiftFilter: SQL;
}

export async function clientReach(d: DB, orgId: string, clientId: string): Promise<ClientReach | null> {
  const client = await d.select({ id: clients.id, name: clients.name }).from(clients).where(and(eq(clients.id, clientId), eq(clients.orgId, orgId))).get();
  if (!client) return null;
  const [siteRows, divRows] = await Promise.all([
    d.select({ id: clientSites.siteId }).from(clientSites).where(and(eq(clientSites.clientId, clientId), eq(clientSites.orgId, orgId))),
    d.select({ id: divisions.id }).from(divisions).where(and(eq(divisions.clientId, clientId), eq(divisions.orgId, orgId))),
  ]);
  const siteIds = siteRows.map((r) => r.id);
  const divisionIds = divRows.map((r) => r.id);
  const mine = or(siteIds.length ? inArray(shifts.siteId, siteIds) : undefined, divisionIds.length ? inArray(providers.divisionId, divisionIds) : undefined) ?? sql`0`;
  return { client, siteIds, divisionIds, shiftFilter: and(mine, eq(shifts.draft, false))! };
}

/** The Providers and Sites a client login may pick in its forms. */
export async function clientPickLists(d: DB, orgId: string, reach: ClientReach): Promise<ClientPickLists> {
  const atMySites = reach.siteIds.length ? d.select({ id: providerSites.providerId }).from(providerSites).where(inArray(providerSites.siteId, reach.siteIds)) : null;
  const [provRows, siteRows] = await Promise.all([
    reach.siteIds.length || reach.divisionIds.length
      ? d
          .select({ id: providers.id, name: providers.name })
          .from(providers)
          .where(
            and(
              eq(providers.orgId, orgId),
              or(reach.divisionIds.length ? inArray(providers.divisionId, reach.divisionIds) : undefined, atMySites ? inArray(providers.id, atMySites) : undefined),
            ),
          )
          .orderBy(asc(providers.name))
      : Promise.resolve([]),
    reach.siteIds.length ? d.select({ id: sites.id, name: sites.name }).from(sites).where(and(eq(sites.orgId, orgId), inArray(sites.id, reach.siteIds))).orderBy(asc(sites.name)) : Promise.resolve([]),
  ]);
  return { providers: provRows, sites: siteRows };
}

/** CLI1: today and the next 13 days, per Provider per day: covered, being filled or clinic closed. */
export async function loadUpcoming(d: DB, orgId: string, clientId: string, now = new Date()): Promise<ClientUpcoming | null> {
  const zone = await orgZone(d, orgId);
  const reach = await clientReach(d, orgId, clientId);
  if (!reach) return null;
  const days = upcomingDays(dateIn(now, zone));
  const rows = await shiftFacts(d, orgId, "all", { from: days[0]!, to: days.at(-1)! }, reach.shiftFilter, now);
  const ids = [...new Set(rows.map((r) => r.providerId))];
  const names: { id: string; name: string; department: string | null }[] = [];
  // D1 allows 100 bound parameters per statement.
  for (let i = 0; i < ids.length; i += 90) {
    names.push(...(await d.select({ id: providers.id, name: providers.name, department: providers.specialty }).from(providers).where(and(eq(providers.orgId, orgId), inArray(providers.id, ids.slice(i, i + 90))))));
  }
  return buildUpcoming({
    client: reach.client,
    days,
    facts: rows.map((r) => ({ date: r.date, providerId: r.providerId, status: r.status, hasScribe: !!r.scribeId })),
    providers: new Map(names.map((p) => [p.id, { name: p.name, department: p.department }])),
  });
}
