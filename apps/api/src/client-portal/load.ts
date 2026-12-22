/**
 * Loads the client metrics dashboard (docs/adr/0036). A Client's Shifts are the Shifts at its
 * Sites plus the Shifts of Providers in its Divisions, so a Provider who works at a shared
 * location still counts for their Client. Drafts and cancelled Shifts don't count. Only counts
 * and Provider, Site and Division names leave this module: never Scribe names, pay or points.
 */
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { buildClientDashboard, clientRange, type ClientDashboard, type ClientDashboardQuery, type ClientShiftFact } from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { dateIn } from "../assistant/util";
import { shiftFacts } from "../client-reports/load";
import { orgZone } from "../org-zone";

const { shifts, providers, sites, divisions, clients, clientSites, attendanceRecords } = schema;

/** D1 allows 100 bound parameters per statement. */
const CHUNK = 90;

async function chunked<T>(ids: string[], run: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...(await run(ids.slice(i, i + CHUNK))));
  return out;
}

export async function loadClientDashboard(d: DB, orgId: string, clientId: string, q: ClientDashboardQuery, now = new Date()): Promise<ClientDashboard | null> {
  const zone = await orgZone(d, orgId);
  const client = await d.select({ id: clients.id, name: clients.name }).from(clients).where(and(eq(clients.id, clientId), eq(clients.orgId, orgId))).get();
  if (!client) return null;
  const today = dateIn(now, zone);
  const { previous, ...range } = clientRange(q, today);

  const [siteRows, divRows] = await Promise.all([
    d.select({ id: clientSites.siteId }).from(clientSites).where(and(eq(clientSites.clientId, clientId), eq(clientSites.orgId, orgId))),
    d.select({ id: divisions.id }).from(divisions).where(and(eq(divisions.clientId, clientId), eq(divisions.orgId, orgId))),
  ]);
  const siteIds = siteRows.map((r) => r.id);
  const divisionIds = divRows.map((r) => r.id);
  const mine = or(siteIds.length ? inArray(shifts.siteId, siteIds) : undefined, divisionIds.length ? inArray(providers.divisionId, divisionIds) : undefined) ?? sql`0`;
  const extra = and(mine, eq(shifts.draft, false));

  const [rows, prevRows] = await Promise.all([shiftFacts(d, orgId, "all", range, extra, now), shiftFacts(d, orgId, "all", previous, extra, now)]);
  const ids = [...rows, ...prevRows].filter((r) => r.status === "assigned").map((r) => r.id);
  const att = new Map(
    (
      await chunked(ids, (part) =>
        d.select({ shiftId: attendanceRecords.shiftId, status: attendanceRecords.status }).from(attendanceRecords).where(and(eq(attendanceRecords.orgId, orgId), inArray(attendanceRecords.shiftId, part))),
      )
    ).map((r) => [r.shiftId!, r.status]),
  );
  const toFact = (r: (typeof rows)[number]): ClientShiftFact => ({
    date: r.date,
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    status: r.status,
    scribeId: r.scribeId,
    providerId: r.providerId,
    siteId: r.siteId,
    divisionId: r.divisionId,
    openedAt: r.openedAt,
    attendance: att.get(r.id) ?? null,
  });

  const providerIds = [...new Set(rows.map((r) => r.providerId))];
  const usedSites = [...new Set(rows.map((r) => r.siteId))];
  const [provRows, siteNames, divNames] = await Promise.all([
    chunked(providerIds, (part) => d.select({ id: providers.id, name: providers.name, department: providers.specialty }).from(providers).where(and(eq(providers.orgId, orgId), inArray(providers.id, part)))),
    chunked(usedSites, (part) => d.select({ id: sites.id, name: sites.name }).from(sites).where(and(eq(sites.orgId, orgId), inArray(sites.id, part)))),
    d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(eq(divisions.orgId, orgId)).orderBy(asc(divisions.name)),
  ]);

  return buildClientDashboard({
    client,
    range,
    previousRange: previous,
    today,
    facts: rows.map(toFact),
    previousFacts: prevRows.map(toFact),
    names: {
      providers: new Map(provRows.map((p) => [p.id, { name: p.name, department: p.department }])),
      sites: new Map(siteNames.map((s) => [s.id, s.name])),
      divisions: new Map(divNames.map((v) => [v.id, v.name])),
    },
  });
}
