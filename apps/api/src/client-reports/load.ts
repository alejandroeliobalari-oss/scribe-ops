/**
 * Reads the facts for client-reports/compute.ts (docs/adr/0030). Every query filters on org_id
 * and, for Chief Scribes, on the Providers in their Divisions (`scope`, auth/scope.ts).
 */
import { and, asc, eq, gte, inArray, lt, ne, sql, type SQL } from "drizzle-orm";
import {
  MANAGER_ROLES,
  parsePreferences,
  previousQuarter,
  quarterRange,
  resolveRange,
  seesAllDivisions,
  yearAgoRange,
  type BusinessReview,
  type ReportResult,
  type ReportSpec,
} from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { orgHasClientLevel } from "../structure/service";
import { addDays, dateIn } from "../assistant/util";
import { localDay, orgOffsetMinutes } from "../metrics/reports";
import { buildReport, commitmentFigures, coverageBy, leadTime, reviewTotals, utilisation, workload, type Fact, type Names } from "./compute";
import { orgZone } from "../org-zone";

const { shifts, providers, sites, scribes, divisions, callOuts, clients, clientSites } = schema;

export type Scope = "all" | string[];
const inScope = (scope: Scope): SQL | undefined => (scope === "all" ? undefined : scope.length ? inArray(shifts.providerId, scope) : sql`0`);

/** D1 allows 100 bound parameters per statement. */
const CHUNK = 90;

const shiftCols = {
  id: shifts.id,
  startsAt: shifts.startsAt,
  endsAt: shifts.endsAt,
  status: shifts.status,
  scribeId: shifts.scribeId,
  siteId: shifts.siteId,
  providerId: shifts.providerId,
  divisionId: providers.divisionId,
  openedAt: shifts.openedAt,
  filledAt: shifts.filledAt,
  createdAt: shifts.createdAt,
  publishedAt: shifts.publishedAt,
};

/** Shifts on org-local dates from..to (inclusive), with their local date. */
export async function shiftFacts(d: DB, orgId: string, scope: Scope, range: { from: string; to: string }, extra?: SQL, now = new Date()) {
  const zone = await orgZone(d, orgId);
  const off = orgOffsetMinutes(zone, now);
  const rows = await d
    .select(shiftCols)
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .where(and(eq(shifts.orgId, orgId), gte(shifts.startsAt, `${addDays(range.from, -1)}T00:00:00.000Z`), lt(shifts.startsAt, `${addDays(range.to, 2)}T00:00:00.000Z`), inScope(scope), extra));
  return rows
    .map((r) => ({ ...r, date: localDay(r.startsAt, off) }))
    .filter((r) => r.date >= range.from && r.date <= range.to);
}

export async function callOutFacts(d: DB, orgId: string, scope: Scope, range: { from: string; to: string }, extra?: SQL): Promise<Fact[]> {
  const rows = await d
    .select({ date: callOuts.date, scribeId: callOuts.scribeId, startsAt: shifts.startsAt, endsAt: shifts.endsAt, status: shifts.status, siteId: shifts.siteId, providerId: shifts.providerId, divisionId: providers.divisionId })
    .from(callOuts)
    .innerJoin(shifts, eq(shifts.id, callOuts.shiftId))
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .where(and(eq(callOuts.orgId, orgId), gte(callOuts.date, range.from), lt(callOuts.date, addDays(range.to, 1)), ne(callOuts.status, "withdrawn"), inScope(scope), extra));
  return rows;
}

export async function loadNames(d: DB, orgId: string): Promise<Names> {
  const [s, si, p, dv, cl, cs] = await Promise.all([
    d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(eq(scribes.orgId, orgId)),
    d.select({ id: sites.id, name: sites.name }).from(sites).where(eq(sites.orgId, orgId)),
    d.select({ id: providers.id, name: providers.name }).from(providers).where(eq(providers.orgId, orgId)),
    d.select({ id: divisions.id, name: divisions.name }).from(divisions).where(eq(divisions.orgId, orgId)),
    d.select({ id: clients.id, name: clients.name }).from(clients).where(eq(clients.orgId, orgId)),
    d.select({ siteId: clientSites.siteId, clientId: clientSites.clientId }).from(clientSites).where(eq(clientSites.orgId, orgId)),
  ]);
  const m = (rows: { id: string; name: string }[]) => new Map(rows.map((r) => [r.id, r.name]));
  return { scribes: m(s), sites: m(si), providers: m(p), divisions: m(dv), clients: m(cl), clientOfSite: new Map(cs.map((r) => [r.siteId, r.clientId])) };
}

// ---------------------------------------------------------------------------
// Report builder (MET3) with year over year (MET7).

export async function runReport(d: DB, orgId: string, scope: Scope, spec: ReportSpec, title: string, now = new Date()): Promise<ReportResult> {
  const zone = await orgZone(d, orgId);
  const today = dateIn(now, zone);
  const range = resolveRange(spec.range.preset, today, spec.range);
  const load = (r: { from: string; to: string }) => (spec.dataset === "call_outs" ? callOutFacts(d, orgId, scope, r) : shiftFacts(d, orgId, scope, r, undefined, now));
  const ly = spec.compareYearAgo ? yearAgoRange(range) : null;
  // A company with no clients (docs/adr/0070): a report grouped or filtered by client, saved
  // before it stopped using them, falls back to the next level down, its Divisions.
  if ((spec.groupBy === "client" || spec.filters.clientIds.length) && !(await orgHasClientLevel(d, orgId))) {
    spec = { ...spec, groupBy: spec.groupBy === "client" ? "division" : spec.groupBy, filters: { ...spec.filters, clientIds: [] } };
  }
  const [names, facts, before] = await Promise.all([loadNames(d, orgId), load(range), ly ? load(ly) : Promise.resolve(null)]);
  return buildReport(spec, title, range, facts, names, ly && before ? { range: ly, facts: before } : null);
}

// ---------------------------------------------------------------------------
// Business review pack (PRO3).

export async function loadReview(d: DB, orgId: string, scope: Scope, clientId: string, quarter: string, now = new Date()): Promise<BusinessReview | null> {
  const zone = await orgZone(d, orgId);
  const client = await d.select({ id: clients.id, name: clients.name, internal: clients.internal }).from(clients).where(and(eq(clients.id, clientId), eq(clients.orgId, orgId))).get();
  // A business review is for a client; "Our own" locations have none (docs/adr/0070).
  if (!client || client.internal) return null;
  const siteRows = await d
    .select({ id: sites.id, name: sites.name })
    .from(clientSites)
    .innerJoin(sites, eq(sites.id, clientSites.siteId))
    .where(and(eq(clientSites.clientId, clientId), eq(clientSites.orgId, orgId)))
    .orderBy(asc(sites.name));
  const range = quarterRange(quarter);
  const prev = quarterRange(previousQuarter(quarter));
  const siteIds = siteRows.map((s) => s.id);
  const atSites = siteIds.length ? inArray(shifts.siteId, siteIds) : sql`0`;
  const names = await loadNames(d, orgId);
  const [facts, prevFacts, outs, prevOuts] = await Promise.all([
    shiftFacts(d, orgId, scope, range, atSites, now),
    shiftFacts(d, orgId, scope, prev, atSites, now),
    callOutFacts(d, orgId, scope, range, atSites),
    callOutFacts(d, orgId, scope, prev, atSites),
  ]);

  // Provider pulse: answers in the quarter's months from Providers who worked at these Sites.
  const providerIds = [...new Set(facts.map((f) => f.providerId))];
  const months = [0, 1, 2].map((i) => {
    const [y, m] = range.from.split("-").map(Number) as [number, number];
    return new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 7);
  });
  const pulses = [];
  for (let i = 0; i < providerIds.length; i += CHUNK) {
    pulses.push(
      ...(await d
        .select({ rating: schema.providerPulses.rating, sentAt: schema.providerPulses.sentAt })
        .from(schema.providerPulses)
        .where(and(eq(schema.providerPulses.orgId, orgId), inArray(schema.providerPulses.providerId, providerIds.slice(i, i + CHUNK)), inArray(schema.providerPulses.period, months)))),
    );
  }
  const ratings = pulses.flatMap((p) => (p.rating === null ? [] : [p.rating]));

  // New scribes: their first-ever covered Shift at the client's Sites falls in this quarter.
  const worked = [...new Set(facts.filter((f) => f.status === "assigned" && f.scribeId).map((f) => f.scribeId!))];
  const newScribes: BusinessReview["scribes"]["newScribes"] = [];
  for (let i = 0; i < worked.length; i += CHUNK) {
    const firsts = await d
      .select({ scribeId: shifts.scribeId, first: sql<string>`min(${shifts.startsAt})`, siteId: shifts.siteId })
      .from(shifts)
      .where(and(eq(shifts.orgId, orgId), eq(shifts.status, "assigned"), atSites, inArray(shifts.scribeId, worked.slice(i, i + CHUNK))))
      .groupBy(shifts.scribeId);
    const off = orgOffsetMinutes(zone, now);
    for (const f of firsts) {
      const day = localDay(f.first, off);
      if (f.scribeId && day >= range.from && day <= range.to) {
        newScribes.push({ id: f.scribeId, name: names.scribes.get(f.scribeId) ?? "Scribe", firstShift: day, site: names.sites.get(f.siteId) ?? "" });
      }
    }
  }
  newScribes.sort((a, b) => a.firstShift.localeCompare(b.firstShift));

  // Commitments for this client, its Sites and the Providers seen here.
  const commitments = await d.select().from(schema.coverageCommitments).where(eq(schema.coverageCommitments.orgId, orgId));
  const relevant = commitments.flatMap((c) => {
    const subset =
      c.kind === "client" && c.targetId === clientId
        ? facts
        : c.kind === "site" && siteIds.includes(c.targetId)
          ? facts.filter((f) => f.siteId === c.targetId)
          : c.kind === "provider" && providerIds.includes(c.targetId)
            ? facts.filter((f) => f.providerId === c.targetId)
            : null;
    if (!subset) return [];
    const t = reviewTotals(subset, 0);
    const label = c.kind === "client" ? client.name : c.kind === "site" ? (names.sites.get(c.targetId) ?? "Site") : (names.providers.get(c.targetId) ?? "Provider");
    return [{ label, targetPct: c.targetPct, actualPct: t.coverage === null ? null : Math.round(t.coverage * 1000) / 10 }];
  });

  // Open concerns (SAM3, docs/adr/0045), whatever the quarter: the pack is what to talk about now.
  const concerns = await d
    .select({ title: schema.clientConcerns.title, raisedOn: schema.clientConcerns.raisedOn, status: schema.clientConcerns.status, providerId: schema.clientConcerns.providerId })
    .from(schema.clientConcerns)
    .where(and(eq(schema.clientConcerns.orgId, orgId), eq(schema.clientConcerns.clientId, clientId), ne(schema.clientConcerns.status, "resolved")))
    .orderBy(asc(schema.clientConcerns.raisedOn));

  return {
    client,
    quarter,
    range,
    generatedOn: dateIn(now, zone),
    sites: siteRows,
    totals: reviewTotals(facts, outs.length),
    previous: reviewTotals(prevFacts, prevOuts.length),
    months: months.map((m) => {
      const inMonth = facts.filter((f) => f.date.startsWith(m) && f.status !== "cancelled");
      const cov = inMonth.filter((f) => f.status === "assigned" && f.scribeId).length;
      return { month: m, shifts: inMonth.length, covered: cov, coverage: inMonth.length ? cov / inMonth.length : null };
    }),
    bySite: coverageBy(facts, (f) => f.siteId, (id) => names.sites.get(id) ?? "Site"),
    byProvider: coverageBy(facts, (f) => f.providerId, (id) => names.providers.get(id) ?? "Provider").map(({ hours: _h, ...r }) => r),
    pulse: { average: ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null, responses: ratings.length, asked: pulses.filter((p) => p.sentAt).length },
    scribes: { worked: worked.length, newScribes },
    commitments: relevant,
    concerns: concerns.map(({ providerId, ...c }) => ({ ...c, provider: providerId ? (names.providers.get(providerId) ?? null) : null })),
  };
}

// ---------------------------------------------------------------------------
// Coverage commitments (PRO4).

export async function commitmentStatuses(d: DB, orgId: string, scope: Scope, now = new Date()) {
  const zone = await orgZone(d, orgId);
  const month = dateIn(now, zone).slice(0, 7);
  const range = { from: `${month}-01`, to: addDays(`${addDays(`${month}-01`, 32).slice(0, 7)}-01`, -1) };
  const [rows, names, facts] = await Promise.all([
    d.select().from(schema.coverageCommitments).where(eq(schema.coverageCommitments.orgId, orgId)),
    loadNames(d, orgId),
    shiftFacts(d, orgId, scope, range, undefined, now),
  ]);
  const nowIso = now.toISOString();
  return rows
    .filter((c) => c.kind !== "provider" || scope === "all" || scope.includes(c.targetId))
    .flatMap((c) => {
      const name = c.kind === "client" ? names.clients.get(c.targetId) : c.kind === "site" ? names.sites.get(c.targetId) : names.providers.get(c.targetId);
      if (!name) return [];
      const subset = facts.filter((f) => (c.kind === "provider" ? f.providerId === c.targetId : c.kind === "site" ? f.siteId === c.targetId : names.clientOfSite.get(f.siteId) === c.targetId));
      return [{ id: c.id, kind: c.kind, targetId: c.targetId, name, targetPct: c.targetPct, month, ...commitmentFigures(subset, nowIso, c.targetPct) }];
    })
    .sort((a, b) => (a.state === "at_risk" ? 0 : 1) - (b.state === "at_risk" ? 0 : 1) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Team metrics (MET4-6).

export async function loadUtilisation(d: DB, orgId: string, range: { from: string; to: string }, now = new Date()) {
  const [people, facts] = await Promise.all([
    d.select({ id: scribes.id, name: scribes.name, preferences: scribes.preferences }).from(scribes).where(and(eq(scribes.orgId, orgId), eq(scribes.active, true))),
    // Utilisation is about the scribe's whole week, so every Division's Shifts count.
    shiftFacts(d, orgId, "all", range, eq(shifts.status, "assigned"), now),
  ]);
  return utilisation(
    people.map((p) => ({ id: p.id, name: p.name, preferredHours: parsePreferences(p.preferences).maxHoursPerWeek })),
    facts,
    range,
  );
}

export async function loadWorkload(d: DB, orgId: string, range: { from: string; to: string }, now = new Date()) {
  const zone = await orgZone(d, orgId);
  const today = dateIn(now, zone);
  const [users, md, log, open, names] = await Promise.all([
    d
      .select({ id: schema.users.id, name: schema.users.name, role: schema.users.role })
      .from(schema.users)
      .where(and(eq(schema.users.orgId, orgId), inArray(schema.users.role, [...MANAGER_ROLES]), sql`${schema.users.removedAt} is null`)),
    d.select({ userId: schema.managerDivisions.userId, divisionId: schema.managerDivisions.divisionId }).from(schema.managerDivisions).innerJoin(divisions, eq(divisions.id, schema.managerDivisions.divisionId)).where(eq(divisions.orgId, orgId)),
    d
      .select({ actorUserId: schema.activityLog.actorUserId, action: schema.activityLog.action })
      .from(schema.activityLog)
      .where(and(eq(schema.activityLog.orgId, orgId), eq(schema.activityLog.actorType, "admin"), gte(schema.activityLog.createdAt, `${range.from}T00:00:00.000Z`), lt(schema.activityLog.createdAt, `${addDays(range.to, 1)}T00:00:00.000Z`))),
    shiftFacts(d, orgId, "all", { from: today, to: addDays(today, 13) }, eq(shifts.status, "open"), now),
    loadNames(d, orgId),
  ]);
  const divs = new Map<string, string[]>();
  for (const r of md) divs.set(r.userId, [...(divs.get(r.userId) ?? []), r.divisionId]);
  return workload(
    users.map((u) => ({ id: u.id, name: u.name, role: u.role, divisionIds: seesAllDivisions(u.role) ? ("all" as const) : (divs.get(u.id) ?? []) })),
    log,
    open,
    names.divisions,
  );
}

export async function loadLeadTime(d: DB, orgId: string, scope: Scope, range: { from: string; to: string }, now = new Date()) {
  const [facts, outs, names] = await Promise.all([shiftFacts(d, orgId, scope, range, undefined, now), callOutFacts(d, orgId, scope, range), loadNames(d, orgId)]);
  return leadTime(
    facts.map((f) => ({ ...f, visibleAt: f.publishedAt ?? f.createdAt })),
    outs,
    names.divisions,
  );
}
