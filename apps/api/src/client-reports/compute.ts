/**
 * Pure maths for round-two workstream 6 (docs/adr/0030): the report builder, the business
 * review pack, coverage commitments, utilisation, chief workload and publish lead time.
 * Plain data in, plain data out; the loaders in load.ts read the database.
 */
import {
  DATASET_OPTIONS,
  REPORT_GROUP_LABELS,
  REPORT_MEASURE_LABELS,
  SHORT_NOTICE_DAYS,
  commitmentState,
  isApprovalAction,
  percentChange,
  utilisationBand,
  type ExportCell,
  type LeadTimeRow,
  type ReportGroup,
  type ReportMeasure,
  type ReportResult,
  type ReportSpec,
  type ReviewTotals,
  type UtilisationRow,
  type WorkloadRow,
} from "@scribe-ops/shared";

const HOUR = 3_600_000;
const DAY = 86_400_000;
const round1 = (n: number) => Math.round(n * 10) / 10;
const ratio = (a: number, b: number) => (b ? a / b : null);
const pct = (r: number | null) => (r === null ? null : Math.round(r * 1000) / 10);

export interface Fact {
  /** Site-local (org offset) date of the Shift or call-out. */
  date: string;
  startsAt: string;
  endsAt: string;
  status: "assigned" | "open" | "cancelled";
  scribeId: string | null;
  siteId: string;
  providerId: string;
  divisionId: string | null;
  openedAt?: string | null;
  filledAt?: string | null;
}

export interface Names {
  scribes: Map<string, string>;
  sites: Map<string, string>;
  providers: Map<string, string>;
  divisions: Map<string, string>;
  clients: Map<string, string>;
  /** Site id to Client id. */
  clientOfSite: Map<string, string>;
}

export const hoursOf = (f: Pick<Fact, "startsAt" | "endsAt">) => Math.max(0, (Date.parse(f.endsAt) - Date.parse(f.startsAt)) / HOUR) || 0;
const covered = (f: Fact) => f.status === "assigned" && !!f.scribeId;

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Monday of the week containing a date. */
export function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

const plusYear = (date: string) => {
  const y = Number(date.slice(0, 4)) + 1;
  return date.slice(5) === "02-29" ? `${y}-02-28` : `${y}${date.slice(4)}`;
};

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The group a fact falls in: a key, a label and a sort key. `date` lets last year's facts land in this year's weeks and months. */
function groupOf(f: Fact, g: ReportGroup, names: Names, date: string): { key: string; label: string; sort: string } {
  switch (g) {
    case "none":
      return { key: "all", label: "Total", sort: "" };
    case "division":
      return f.divisionId ? { key: f.divisionId, label: names.divisions.get(f.divisionId) ?? "Division", sort: "" } : { key: "-", label: "No division", sort: "~" };
    case "client": {
      const c = names.clientOfSite.get(f.siteId);
      return c ? { key: c, label: names.clients.get(c) ?? "Client", sort: "" } : { key: "-", label: "No client", sort: "~" };
    }
    case "site":
      return { key: f.siteId, label: names.sites.get(f.siteId) ?? "Site", sort: "" };
    case "provider":
      return { key: f.providerId, label: names.providers.get(f.providerId) ?? "Provider", sort: "" };
    case "scribe":
      return f.scribeId ? { key: f.scribeId, label: names.scribes.get(f.scribeId) ?? "Scribe", sort: "" } : { key: "-", label: "No scribe (open)", sort: "~" };
    case "weekday": {
      const i = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
      return { key: String(i), label: WEEKDAYS[i]!, sort: String(i) };
    }
    case "week": {
      const w = mondayOf(date);
      return { key: w, label: `Week of ${w}`, sort: w };
    }
    case "month":
      return { key: date.slice(0, 7), label: date.slice(0, 7), sort: date.slice(0, 7) };
    case "status":
      return covered(f) ? { key: "covered", label: "Covered", sort: "0" } : { key: "open", label: "Open", sort: "1" };
  }
}

interface Acc {
  label: string;
  sort: string;
  shifts: number;
  covered: number;
  open: number;
  hours: number;
  scribes: Set<string>;
  callOuts: number;
}

function accumulate(facts: Fact[], spec: ReportSpec, names: Names, shiftDate: (d: string) => string): Map<string, Acc> {
  const out = new Map<string, Acc>();
  for (const f of facts) {
    if (f.status === "cancelled" && spec.dataset === "shifts") continue;
    const g = groupOf(f, spec.groupBy, names, shiftDate(f.date));
    const a = out.get(g.key) ?? { label: g.label, sort: g.sort, shifts: 0, covered: 0, open: 0, hours: 0, scribes: new Set<string>(), callOuts: 0 };
    if (spec.dataset === "call_outs") {
      a.callOuts++;
      if (f.scribeId) a.scribes.add(f.scribeId);
    } else {
      a.shifts++;
      if (covered(f)) {
        a.covered++;
        a.hours += hoursOf(f);
        a.scribes.add(f.scribeId!);
      } else a.open++;
    }
    out.set(g.key, a);
  }
  return out;
}

function measureOf(a: Acc | undefined, m: ReportMeasure): number | null {
  if (!a) return m === "coverage" ? null : 0;
  switch (m) {
    case "shifts":
      return a.shifts;
    case "covered":
      return a.covered;
    case "open":
      return a.open;
    case "coverage":
      return pct(ratio(a.covered, a.shifts));
    case "hours":
      return round1(a.hours);
    case "scribes":
      return a.scribes.size;
    case "call_outs":
      return a.callOuts;
  }
}

/** Applies the spec's filters (Division, Client, Site, Provider, covered/open). */
export function filterFacts(facts: Fact[], spec: ReportSpec, names: Names): Fact[] {
  const f = spec.filters;
  const div = new Set(f.divisionIds);
  const cli = new Set(f.clientIds);
  const site = new Set(f.siteIds);
  const prov = new Set(f.providerIds);
  return facts.filter(
    (x) =>
      (!div.size || (x.divisionId !== null && div.has(x.divisionId))) &&
      (!cli.size || cli.has(names.clientOfSite.get(x.siteId) ?? "")) &&
      (!site.size || site.has(x.siteId)) &&
      (!prov.size || prov.has(x.providerId)) &&
      (spec.dataset !== "shifts" || !f.status || (f.status === "covered" ? covered(x) : !covered(x))),
  );
}

/**
 * The report builder (MET3): one row per group with the chosen measures, a Total row, and
 * with compareYearAgo (MET7) each measure's value for the same dates last year and the change.
 */
export function buildReport(
  spec: ReportSpec,
  title: string,
  range: { from: string; to: string },
  facts: Fact[],
  names: Names,
  lastYear: { range: { from: string; to: string }; facts: Fact[] } | null,
): ReportResult {
  const measures = spec.measures.filter((m) => DATASET_OPTIONS[spec.dataset].measures.includes(m));
  const now = accumulate(filterFacts(facts, spec, names), spec, names, (d) => d);
  const before = lastYear ? accumulate(filterFacts(lastYear.facts, spec, names), spec, names, plusYear) : null;
  const keys = [...new Set([...now.keys(), ...(before?.keys() ?? [])])];
  const label = (k: string) => (now.get(k) ?? before?.get(k))!;
  const timeOrder = spec.groupBy === "week" || spec.groupBy === "month" || spec.groupBy === "weekday" || spec.groupBy === "status";
  keys.sort((a, b) => {
    const A = label(a);
    const B = label(b);
    if (timeOrder) return A.sort.localeCompare(B.sort);
    if (A.sort !== B.sort) return A.sort.localeCompare(B.sort);
    const first = measures[0]!;
    return (measureOf(now.get(b), first) ?? -1) - (measureOf(now.get(a), first) ?? -1) || A.label.localeCompare(B.label);
  });

  const cellsFor = (a: Acc | undefined, b: Acc | undefined): ExportCell[] =>
    measures.flatMap((m) => {
      const v = measureOf(a, m);
      if (!before) return [v];
      const w = measureOf(b, m);
      const change = m === "coverage" ? (v === null || w === null ? null : round1(v - w)) : percentChange(v, w);
      return [v, w, change];
    });

  const columns = [spec.groupBy === "none" ? "" : REPORT_GROUP_LABELS[spec.groupBy]].concat(
    measures.flatMap((m) => {
      const l = REPORT_MEASURE_LABELS[m];
      return before ? [l, `${l} last year`, m === "coverage" ? `${l} change (points)` : `${l} change %`] : [l];
    }),
  );
  const rows: ExportCell[][] = keys.map((k) => [label(k).label, ...cellsFor(now.get(k), before?.get(k))]);
  if (spec.groupBy !== "none" && keys.length > 1) {
    const total = (m: Map<string, Acc> | null): Acc | undefined => {
      if (!m) return undefined;
      const t: Acc = { label: "Total", sort: "", shifts: 0, covered: 0, open: 0, hours: 0, scribes: new Set(), callOuts: 0 };
      for (const a of m.values()) {
        t.shifts += a.shifts;
        t.covered += a.covered;
        t.open += a.open;
        t.hours += a.hours;
        t.callOuts += a.callOuts;
        a.scribes.forEach((s) => t.scribes.add(s));
      }
      return t;
    };
    rows.push(["Total", ...cellsFor(total(now), total(before))]);
  }
  if (spec.groupBy === "none" && rows.length === 0) rows.push(["Total", ...cellsFor(undefined, before ? undefined : undefined)]);
  return { title, range, yearAgo: lastYear?.range ?? null, columns, rows };
}

// ---------------------------------------------------------------------------
// Business review pack (PRO3).

export function reviewTotals(facts: Fact[], callOuts: number): ReviewTotals {
  const live = facts.filter((f) => f.status !== "cancelled");
  const cov = live.filter(covered);
  const opened = live.filter((f) => f.openedAt);
  const filled = opened.filter((f) => covered(f) && f.filledAt);
  const ttf = filled.map((f) => (Date.parse(f.filledAt!) - Date.parse(f.openedAt!)) / HOUR).filter((h) => h >= 0);
  const m = median(ttf);
  return {
    shifts: live.length,
    covered: cov.length,
    coverage: ratio(cov.length, live.length),
    fillRate: ratio(filled.length, opened.length),
    openShifts: opened.length,
    filledOpenShifts: filled.length,
    medianTimeToFillHours: m === null ? null : round1(m),
    hours: round1(cov.reduce((s, f) => s + hoursOf(f), 0)),
    callOuts,
  };
}

export function coverageBy<K extends string>(facts: Fact[], keyOf: (f: Fact) => K, nameOf: (k: K) => string) {
  const m = new Map<K, { shifts: number; covered: number; hours: number }>();
  for (const f of facts) {
    if (f.status === "cancelled") continue;
    const k = keyOf(f);
    const a = m.get(k) ?? { shifts: 0, covered: 0, hours: 0 };
    a.shifts++;
    if (covered(f)) {
      a.covered++;
      a.hours += hoursOf(f);
    }
    m.set(k, a);
  }
  return [...m.entries()]
    .map(([id, a]) => ({ id, name: nameOf(id), shifts: a.shifts, covered: a.covered, coverage: ratio(a.covered, a.shifts), hours: round1(a.hours) }))
    .sort((a, b) => b.shifts - a.shifts || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Coverage commitments (PRO4).

export function commitmentFigures(facts: Fact[], nowIso: string, targetPct: number) {
  const live = facts.filter((f) => f.status !== "cancelled");
  const past = live.filter((f) => f.startsAt < nowIso);
  const cov = live.filter(covered).length;
  const { state, shortBy } = commitmentState(targetPct, live.length, cov);
  return { shifts: live.length, covered: cov, soFar: ratio(past.filter(covered).length, past.length), projected: ratio(cov, live.length), state, shortBy };
}

// ---------------------------------------------------------------------------
// Team metrics (MET4-6).

export function utilisation(
  scribes: { id: string; name: string; preferredHours: number | null }[],
  facts: Fact[],
  range: { from: string; to: string },
): UtilisationRow[] {
  const days = Math.round((Date.parse(`${range.to}T00:00:00Z`) - Date.parse(`${range.from}T00:00:00Z`)) / DAY) + 1;
  const weeks = Math.max(1, days / 7);
  const hours = new Map<string, number>();
  for (const f of facts) if (covered(f)) hours.set(f.scribeId!, (hours.get(f.scribeId!) ?? 0) + hoursOf(f));
  const order = { room: 0, over: 1, ok: 2, unknown: 3 } as const;
  return scribes
    .map((s) => {
      const perWeek = round1((hours.get(s.id) ?? 0) / weeks);
      const band = utilisationBand(perWeek, s.preferredHours);
      return { scribe: { id: s.id, name: s.name }, preferredHours: s.preferredHours, scheduledHoursPerWeek: perWeek, ratio: s.preferredHours ? Math.round((perWeek / s.preferredHours) * 100) / 100 : null, band };
    })
    .sort((a, b) => order[a.band] - order[b.band] || (a.ratio ?? 0) - (b.ratio ?? 0) || a.scribe.name.localeCompare(b.scribe.name));
}

export function workload(
  managers: { id: string; name: string; role: string; divisionIds: string[] | "all" }[],
  log: { actorUserId: string | null; action: string }[],
  openShifts: { divisionId: string | null }[],
  divisionNames: Map<string, string>,
): WorkloadRow[] {
  const by = new Map<string, { approvals: number; tasks: number; scheduling: number }>();
  for (const e of log) {
    if (!e.actorUserId) continue;
    const a = by.get(e.actorUserId) ?? { approvals: 0, tasks: 0, scheduling: 0 };
    if (isApprovalAction(e.action)) a.approvals++;
    else if (e.action.startsWith("task.")) a.tasks++;
    else if (/^(shift|open_shift|coverage|pattern|closure|schedule)\./.test(e.action)) a.scheduling++;
    else continue;
    by.set(e.actorUserId, a);
  }
  return managers
    .map((m) => {
      const a = by.get(m.id) ?? { approvals: 0, tasks: 0, scheduling: 0 };
      const mine = m.divisionIds;
      const openGaps = openShifts.filter((s) => mine === "all" || (s.divisionId !== null && mine.includes(s.divisionId))).length;
      return {
        user: { id: m.id, name: m.name },
        role: m.role,
        divisions: mine === "all" ? ["All divisions"] : mine.map((d) => divisionNames.get(d) ?? "Division"),
        ...a,
        total: a.approvals + a.tasks + a.scheduling,
        openGaps,
      };
    })
    .sort((a, b) => b.total - a.total || a.user.name.localeCompare(b.user.name));
}

export function leadTime(
  facts: (Fact & { visibleAt: string })[],
  callOuts: { divisionId: string | null }[],
  divisionNames: Map<string, string>,
): LeadTimeRow[] {
  const by = new Map<string, { lead: number[]; covered: number }>();
  for (const f of facts) {
    if (f.status === "cancelled") continue;
    const k = f.divisionId ?? "";
    const a = by.get(k) ?? { lead: [], covered: 0 };
    a.lead.push(Math.max(0, (Date.parse(f.startsAt) - Date.parse(f.visibleAt)) / DAY));
    if (covered(f)) a.covered++;
    by.set(k, a);
  }
  const outs = new Map<string, number>();
  for (const c of callOuts) outs.set(c.divisionId ?? "", (outs.get(c.divisionId ?? "") ?? 0) + 1);
  return [...by.entries()]
    .map(([k, a]) => {
      const short = a.lead.filter((d) => d < SHORT_NOTICE_DAYS).length;
      const m = median(a.lead);
      const n = outs.get(k) ?? 0;
      return {
        division: { id: k, name: k ? (divisionNames.get(k) ?? "Division") : "No division" },
        shifts: a.lead.length,
        medianDays: m === null ? null : round1(m),
        shortNotice: short,
        shortShare: ratio(short, a.lead.length),
        callOuts: n,
        callOutRate: a.covered ? round1((n / a.covered) * 100) : null,
      };
    })
    .sort((a, b) => (a.medianDays ?? 1e9) - (b.medianDays ?? 1e9) || a.division.name.localeCompare(b.division.name));
}
