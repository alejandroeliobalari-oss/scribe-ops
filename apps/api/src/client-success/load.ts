/**
 * Reads the numbers behind the all-clients overview (SAM2), the client health score (SAM1) and
 * staffing risk (SAM7), docs/adr/0045. Every query filters on org_id; callers pass the Clients
 * the person may see (clients/wall.ts). Numbers are computed here; AI never writes them (ADR 0020).
 *
 * A Client's Shifts are the Shifts at its Sites plus the Shifts of Providers in its Divisions,
 * as on the client dashboard (docs/adr/0036). Drafts don't count.
 */
import { and, eq, gte, inArray, isNull, lt, ne, or } from "drizzle-orm";
import {
  SATISFACTION_WINDOW_DAYS,
  healthConfig,
  satisfactionAverage,
  byAttention,
  clientHealth,
  concernOverdue,
  noticeOf,
  type ClientMonth,
  type ClientOverviewRow,
  type ClientsHealthOverview,
  type StaffingRisk,
  type Tunables,
} from "@scribe-ops/shared";
import { schema, type DB } from "../db/client";
import { addDays, dateIn } from "../assistant/util";
import { callOutFacts, shiftFacts } from "../client-reports/load";
import { hoursOf, reviewTotals } from "../client-reports/compute";
import { clientsOfScribes, loadWall, type Wall } from "../clients/wall";
import { getTunables } from "../tunables/service";
import { orgZone } from "../org-zone";

const {
  clients,
  shifts,
  providers,
  scribes,
  weeklyPatterns,
  coverageCommitments,
  clientConcerns,
  clientPipeline,
  clientSatisfaction,
} = schema;
const round1 = (n: number) => Math.round(n * 10) / 10;

type ShiftFact = Awaited<ReturnType<typeof shiftFacts>>[number];

/** First day of the month `back` months before the month of `today`. */
function monthStart(today: string, back: number): string {
  const [y, m] = today.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10);
}
function monthEnd(today: string): string {
  const [y, m] = today.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Which Client a Shift counts for: its Site's Client, else its Provider's Division's Client. */
export function clientOfShift(
  f: { siteId: string; divisionId: string | null },
  wall: Wall,
): string | null {
  return (
    wall.siteClient.get(f.siteId) ??
    (f.divisionId ? (wall.divisionClient.get(f.divisionId) ?? null) : null)
  );
}

export interface ClientFacts {
  wall: Wall;
  today: string;
  clients: {
    id: string;
    name: string;
    renewalOn: string | null;
    nextReviewOn: string | null;
  }[];
  /** Shifts from six months back to 30 days ahead, by Client. */
  facts: Map<string, ShiftFact[]>;
  callOuts30: Map<string, number>;
  shortNotice30: Map<string, number>;
  targets: Map<string, number>;
  concerns: Map<string, { open: number; overdue: number }>;
  pipelineOpen: Map<string, number>;
  risks: Map<string, StaffingRisk[]>;
  /** Average client satisfaction (CLI6, docs/adr/0046) over the last SATISFACTION_WINDOW_DAYS. */
  satisfaction: Map<string, number | null>;
  /** Settings > Clients values (docs/adr/0052). */
  tunables: Tunables;
}

/** Loads everything the overview needs for the Clients in `clientIds` (null = every Client). */
export async function loadClientFacts(
  d: DB,
  orgId: string,
  clientIds: readonly string[] | null,
  now = new Date(),
): Promise<ClientFacts> {
  const zone = await orgZone(d, orgId);
  const today = dateIn(now, zone);
  const [wall, tunables] = await Promise.all([
    loadWall(d, orgId),
    getTunables(d, orgId),
  ]);
  const all = await d
    .select({
      id: clients.id,
      name: clients.name,
      renewalOn: clients.renewalOn,
      nextReviewOn: clients.nextReviewOn,
    })
    .from(clients)
    // "Our own" locations aren't a client to look after (docs/adr/0070).
    .where(and(eq(clients.orgId, orgId), eq(clients.internal, false)));
  const mine = clientIds ? all.filter((c) => clientIds.includes(c.id)) : all;
  const wanted = new Set(mine.map((c) => c.id));
  // Six months for the charts, or further back when "knows a provider" looks further (Settings > Clients).
  const from = [
    monthStart(today, 5),
    addDays(today, -tunables["risk.knowsProviderDays"]),
  ].sort()[0]!;
  const to = [monthEnd(today), addDays(today, 30)].sort().at(-1)!;
  const last30 = { from: addDays(today, -29), to: today };

  const [rows, outs, cancelled, commitments, concerns, pipeline, answers] =
    await Promise.all([
      wanted.size
        ? shiftFacts(
            d,
            orgId,
            "all",
            { from, to },
            eq(shifts.draft, false),
            now,
          )
        : Promise.resolve([]),
      wanted.size ? callOutFacts(d, orgId, "all", last30) : Promise.resolve([]),
      wanted.size
        ? d
            .select({
              siteId: shifts.siteId,
              divisionId: providers.divisionId,
              startsAt: shifts.startsAt,
              noticeAt: shifts.cancelNoticeAt,
            })
            .from(shifts)
            .innerJoin(providers, eq(providers.id, shifts.providerId))
            .where(
              and(
                eq(shifts.orgId, orgId),
                eq(shifts.status, "cancelled"),
                eq(shifts.cancelReason, "provider_cancelled"),
                gte(
                  shifts.startsAt,
                  `${addDays(last30.from, -1)}T00:00:00.000Z`,
                ),
                lt(shifts.startsAt, `${addDays(today, 1)}T12:00:00.000Z`),
              ),
            )
        : Promise.resolve([]),
      d
        .select({
          targetId: coverageCommitments.targetId,
          targetPct: coverageCommitments.targetPct,
        })
        .from(coverageCommitments)
        .where(
          and(
            eq(coverageCommitments.orgId, orgId),
            eq(coverageCommitments.kind, "client"),
          ),
        ),
      d
        .select({
          clientId: clientConcerns.clientId,
          status: clientConcerns.status,
          dueOn: clientConcerns.dueOn,
        })
        .from(clientConcerns)
        .where(
          and(
            eq(clientConcerns.orgId, orgId),
            ne(clientConcerns.status, "resolved"),
          ),
        ),
      d
        .select({ clientId: clientPipeline.clientId })
        .from(clientPipeline)
        .where(
          and(
            eq(clientPipeline.orgId, orgId),
            inArray(clientPipeline.stage, ["requested", "hiring", "training"]),
          ),
        ),
      d
        .select({
          clientId: clientSatisfaction.clientId,
          score: clientSatisfaction.score,
        })
        .from(clientSatisfaction)
        .where(
          and(
            eq(clientSatisfaction.orgId, orgId),
            gte(
              clientSatisfaction.createdAt,
              `${addDays(today, -SATISFACTION_WINDOW_DAYS)}T00:00:00.000Z`,
            ),
          ),
        ),
    ]);

  const facts = new Map<string, ShiftFact[]>();
  for (const f of rows) {
    const c = clientOfShift(f, wall);
    if (c && wanted.has(c)) (facts.get(c) ?? facts.set(c, []).get(c)!).push(f);
  }
  const count = <T>(xs: T[], keyOf: (x: T) => string | null) => {
    const m = new Map<string, number>();
    for (const x of xs) {
      const k = keyOf(x);
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  };
  const shortNotice = cancelled.filter(
    (s) =>
      s.noticeAt &&
      noticeOf(s.startsAt, s.noticeAt, zone).kind !== "advance" &&
      s.startsAt.slice(0, 10) >= addDays(last30.from, -1),
  );
  const concernCounts = new Map<string, { open: number; overdue: number }>();
  for (const c of concerns) {
    const a = concernCounts.get(c.clientId) ?? { open: 0, overdue: 0 };
    a.open++;
    if (concernOverdue({ status: c.status, dueOn: c.dueOn }, today))
      a.overdue++;
    concernCounts.set(c.clientId, a);
  }
  return {
    wall,
    today,
    clients: mine,
    facts,
    callOuts30: count(outs, (o) => clientOfShift(o, wall)),
    shortNotice30: count(shortNotice, (s) => clientOfShift(s, wall)),
    targets: new Map(commitments.map((c) => [c.targetId, c.targetPct])),
    concerns: concernCounts,
    pipelineOpen: count(pipeline, (p) => p.clientId),
    risks: await staffingRisks(
      d,
      orgId,
      wall,
      mine.map((c) => c.id),
      facts,
      today,
      tunables,
    ),
    satisfaction: new Map(
      mine.map((c) => [
        c.id,
        satisfactionAverage(
          answers.filter((a) => a.clientId === c.id).map((a) => a.score),
        ),
      ]),
    ),
    tunables,
  };
}

/** Coverage and hours per month, oldest first; the current month counts Shifts started so far. */
export function clientMonths(
  facts: ShiftFact[],
  today: string,
  nowIso: string,
): ClientMonth[] {
  return [5, 4, 3, 2, 1, 0].map((back) => {
    const month = monthStart(today, back).slice(0, 7);
    const live = facts.filter(
      (f) =>
        f.date.startsWith(month) &&
        f.status !== "cancelled" &&
        f.startsAt < nowIso,
    );
    const cov = live.filter((f) => f.status === "assigned" && f.scribeId);
    return {
      month,
      shifts: live.length,
      covered: cov.length,
      coverage: live.length ? cov.length / live.length : null,
      hours: round1(cov.reduce((s, f) => s + hoursOf(f), 0)),
    };
  });
}

export function overviewRow(
  cf: ClientFacts,
  client: ClientFacts["clients"][number],
  nowIso: string,
): ClientOverviewRow {
  const facts = cf.facts.get(client.id) ?? [];
  const months = clientMonths(facts, cf.today, nowIso);
  const thisMonth = months.at(-1)!;
  const recent = facts.filter(
    (f) =>
      f.date >= addDays(cf.today, -29) &&
      f.date <= cf.today &&
      f.startsAt < nowIso,
  );
  const totals = reviewTotals(recent, 0);
  const target = cf.targets.get(client.id);
  const concerns = cf.concerns.get(client.id) ?? { open: 0, overdue: 0 };
  const risks = cf.risks.get(client.id) ?? [];
  const hc = healthConfig(cf.tunables);
  const health = clientHealth(
    {
      coverage: thisMonth.coverage,
      targetPct: target ?? hc.defaultTarget,
      shifts30: totals.shifts,
      callOuts30: cf.callOuts30.get(client.id) ?? 0,
      shortNoticeCancellations30: cf.shortNotice30.get(client.id) ?? 0,
      medianTimeToFillHours: totals.medianTimeToFillHours,
      openConcerns: concerns.open,
      overdueConcerns: concerns.overdue,
      staffingRisks: risks.length,
      // Client satisfaction (CLI6): null until a client login answers, and then it counts.
      satisfaction: cf.satisfaction.get(client.id) ?? null,
    },
    hc.weights,
    hc.limits,
    hc.bands,
  );
  return {
    id: client.id,
    name: client.name,
    hoursThisMonth: thisMonth.hours,
    coverageThisMonth: thisMonth.coverage,
    targetPct: target ?? hc.defaultTarget,
    hasCommitment: target !== undefined,
    months,
    openConcerns: concerns.open,
    overdueConcerns: concerns.overdue,
    pipelineOpen: cf.pipelineOpen.get(client.id) ?? 0,
    staffingRisks: risks.length,
    renewalOn: client.renewalOn,
    nextReviewOn: client.nextReviewOn,
    health,
  };
}

export async function loadOverview(
  d: DB,
  orgId: string,
  clientIds: readonly string[] | null,
  now = new Date(),
): Promise<ClientsHealthOverview> {
  const cf = await loadClientFacts(d, orgId, clientIds, now);
  const nowIso = now.toISOString();
  return {
    month: cf.today.slice(0, 7),
    clients: byAttention(cf.clients.map((c) => overviewRow(cf, c, nowIso))),
    weights: { ...healthConfig(cf.tunables).weights },
  };
}

/**
 * Staffing risk (SAM7) for each Client:
 * - one_scribe: a Provider with Shifts in the next 30 days (or a current Weekly Pattern) whom at
 *   most one active Scribe knows. Knowing = covered one of their Shifts since the start of the
 *   "knows a provider" window (Settings > Clients, default 180 days), or being on their current Weekly Pattern.
 * - leaving: a Scribe on a current Weekly Pattern for one of the Client's Providers whose Last
 *   Day Available is within the "leaving" window (Settings > Clients, default 60 days).
 * - trainee: an active Scribe of the Client still In Training (solo date ahead, or onboarding
 *   stage training/shadowing).
 */
async function staffingRisks(
  d: DB,
  orgId: string,
  wall: Wall,
  clientIds: string[],
  facts: Map<string, ShiftFact[]>,
  today: string,
  t: Tunables,
): Promise<Map<string, StaffingRisk[]>> {
  const out = new Map<string, StaffingRisk[]>();
  if (!clientIds.length) return out;
  const [people, patterns, provs] = await Promise.all([
    d
      .select({
        id: scribes.id,
        name: scribes.name,
        lda: scribes.lastDayAvailable,
        soloFrom: scribes.soloFrom,
        stage: scribes.onboardingStage,
      })
      .from(scribes)
      .where(and(eq(scribes.orgId, orgId), eq(scribes.active, true))),
    d
      .select({
        scribeId: weeklyPatterns.scribeId,
        providerId: weeklyPatterns.providerId,
        siteId: weeklyPatterns.siteId,
        divisionId: providers.divisionId,
      })
      .from(weeklyPatterns)
      .innerJoin(providers, eq(providers.id, weeklyPatterns.providerId))
      .where(
        and(
          eq(weeklyPatterns.orgId, orgId),
          or(
            isNull(weeklyPatterns.validUntil),
            gte(weeklyPatterns.validUntil, today),
          ),
        ),
      ),
    d
      .select({
        id: providers.id,
        name: providers.name,
        endDate: providers.endDate,
      })
      .from(providers)
      .where(eq(providers.orgId, orgId)),
  ]);
  const person = new Map(people.map((p) => [p.id, p]));
  const provider = new Map(provs.map((p) => [p.id, p]));
  const leavingBy = addDays(today, t["risk.leavingDays"]);
  const knownSince = addDays(today, -t["risk.knowsProviderDays"]);
  const ofScribe = await clientsOfScribes(
    d,
    orgId,
    wall,
    people.map((p) => p.id),
    "client",
  );

  for (const clientId of clientIds) {
    const risks: StaffingRisk[] = [];
    const mineFacts = facts.get(clientId) ?? [];
    const minePatterns = patterns.filter(
      (p) => clientOfShift(p, wall) === clientId,
    );
    // Providers that matter now: Shifts in the next 30 days or a current Weekly Pattern.
    const upcoming = new Set([
      ...mineFacts
        .filter((f) => f.date >= today && f.status !== "cancelled")
        .map((f) => f.providerId),
      ...minePatterns.map((p) => p.providerId),
    ]);
    const knows = new Map<string, Set<string>>();
    const know = (providerId: string, scribeId: string | null) => {
      if (!scribeId || !person.has(scribeId)) return;
      const lda = person.get(scribeId)!.lda;
      if (lda && lda < today) return;
      (
        knows.get(providerId) ??
        knows.set(providerId, new Set()).get(providerId)!
      ).add(scribeId);
    };
    for (const f of mineFacts)
      if (f.status === "assigned" && f.date <= today && f.date >= knownSince)
        know(f.providerId, f.scribeId);
    for (const p of minePatterns) know(p.providerId, p.scribeId);
    for (const pid of upcoming) {
      const p = provider.get(pid);
      if (!p || (p.endDate && p.endDate < today)) continue;
      const who = [...(knows.get(pid) ?? [])];
      if (who.length > 1) continue;
      const only = who[0] ? person.get(who[0])! : null;
      risks.push({
        kind: "one_scribe",
        provider: { id: p.id, name: p.name },
        scribe: only ? { id: only.id, name: only.name } : null,
        date: null,
        text: only
          ? `Only ${only.name} has worked with ${p.name}. Train a backup.`
          : `No scribe has worked with ${p.name} yet.`,
      });
    }
    const leavingSeen = new Set<string>();
    for (const pt of minePatterns) {
      const s = pt.scribeId ? person.get(pt.scribeId) : undefined;
      const p = provider.get(pt.providerId);
      if (
        !s?.lda ||
        !p ||
        s.lda < today ||
        s.lda > leavingBy ||
        leavingSeen.has(`${s.id}:${p.id}`)
      )
        continue;
      leavingSeen.add(`${s.id}:${p.id}`);
      risks.push({
        kind: "leaving",
        provider: { id: p.id, name: p.name },
        scribe: { id: s.id, name: s.name },
        date: s.lda,
        text: `${s.name}, ${p.name}'s regular scribe, leaves on ${s.lda}.`,
      });
    }
    for (const s of people) {
      const inTraining =
        (s.soloFrom && s.soloFrom > today) ||
        s.stage === "training" ||
        s.stage === "shadowing";
      if (!inTraining || !(ofScribe.get(s.id) ?? []).includes(clientId))
        continue;
      risks.push({
        kind: "trainee",
        provider: null,
        scribe: { id: s.id, name: s.name },
        date: s.soloFrom && s.soloFrom > today ? s.soloFrom : null,
        text:
          s.soloFrom && s.soloFrom > today
            ? `${s.name} is in training until ${s.soloFrom}.`
            : `${s.name} is in training with no solo date yet.`,
      });
    }
    const order = { leaving: 0, one_scribe: 1, trainee: 2 } as const;
    risks.sort(
      (a, b) => order[a.kind] - order[b.kind] || a.text.localeCompare(b.text),
    );
    out.set(clientId, risks);
  }
  return out;
}
