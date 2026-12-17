/**
 * Pure report maths for workstream 8 (packages/shared/src/reports.ts). The loaders in
 * metrics/load.ts read the database; everything here is plain data in, plain data out.
 */
import {
  AUTOMATION_KINDS,
  MINUTES_SAVED_PER_AUTOMATION,
  NO_DIVISION,
  WEEKDAY_NAMES,
  riskLevel,
  type AutomationKind,
  type CountRow,
  type CoverageForecast,
  type DivisionRow,
  type HeadcountMonth,
  type ProviderCoverageRow,
  type ReportsSummary,
  type RoiSummary,
  type SpendMonth,
  type UnfilledRisk,
} from "@scribe-ops/shared";

const HOUR = 3_600_000;
const DAY = 86_400_000;
const round1 = (n: number) => Math.round(n * 10) / 10;
const ratio = (a: number, b: number) => (b ? a / b : null);

export interface ReportShift {
  id: string;
  startsAt: string;
  endsAt: string;
  status: "assigned" | "open" | "cancelled";
  scribeId: string | null;
  siteId: string;
  providerId: string;
  divisionId: string | null;
  incentiveCents: number | null;
  openedAt: string | null;
  filledAt: string | null;
}

export interface ReportCallOut {
  scribeId: string;
  shiftId: string;
  /** Site-local date. */
  date: string;
  siteId: string;
  divisionId: string | null;
}

export interface ReportScribe {
  id: string;
  name: string;
  startDate: string | null;
  createdAt: string;
  lastDayAvailable: string | null;
  active: boolean;
}

export interface Lookup {
  scribes: Map<string, string>;
  sites: Map<string, string>;
  providers: Map<string, { name: string; divisionId: string | null }>;
  divisions: Map<string, string>;
}

/** Local date of an instant, given a fixed UTC offset in minutes (cheap; see orgOffsetMinutes). */
export const localDay = (iso: string, offsetMin: number) => new Date(Date.parse(iso) + offsetMin * 60_000).toISOString().slice(0, 10);

/** The org time zone's UTC offset (minutes) at one instant; computed once per report to keep CPU low. */
export function orgOffsetMinutes(timeZone: string, at = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(at);
  const name = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = name.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!m) return 0;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
/** Sunday that starts the Sunday-to-Saturday overtime week (Settings > Schedule). */
export const sundayOf = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - weekday(day) * DAY).toISOString().slice(0, 10);
const hours = (s: Pick<ReportShift, "startsAt" | "endsAt">) => Math.max(0, (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / HOUR) || 0;

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number) as [number, number];
  const end = to.slice(0, 7);
  for (let i = 0; i < 240; i++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key > end) break;
    out.push(key);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/**
 * Overtime hours per Shift: for each Scribe and Sunday-to-Saturday week, hours past the weekly
 * limit, charged to the Shifts that crossed it (in start order). Needs the whole weeks loaded.
 */
export function overtimeByShift(shifts: ReportShift[], weeklyLimit: number, offsetMin: number): Map<string, number> {
  const groups = new Map<string, ReportShift[]>();
  for (const s of shifts) {
    if (s.status !== "assigned" || !s.scribeId) continue;
    const key = `${s.scribeId}|${sundayOf(localDay(s.startsAt, offsetMin))}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const out = new Map<string, number>();
  for (const list of groups.values()) {
    let total = 0;
    for (const s of list.sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
      const h = hours(s);
      const over = Math.max(0, total + h - Math.max(weeklyLimit, total));
      if (over > 0) out.set(s.id, over);
      total += h;
    }
  }
  return out;
}

export interface ReportInput {
  range: { from: string; to: string };
  /** Shifts from the Sunday before `from` to the Saturday after `to` (for whole overtime weeks). */
  shifts: ReportShift[];
  callOuts: ReportCallOut[];
  /** Attendance marks on Shifts (workstream 7); late and no_show are counted. */
  attendance?: { shiftId: string; status: string | null }[];
  scribes: ReportScribe[];
  lookup: Lookup;
  weeklyHoursLimit: number;
  offsetMin: number;
  today: string;
}

export function computeReports(input: ReportInput): ReportsSummary {
  const { range, lookup, offsetMin } = input;
  const inRange = (day: string) => day >= range.from && day <= range.to;
  const overtime = overtimeByShift(input.shifts, input.weeklyHoursLimit, offsetMin);
  const shifts = input.shifts.filter((s) => s.status !== "cancelled" && inRange(localDay(s.startsAt, offsetMin)));
  const callOuts = input.callOuts.filter((c) => inRange(c.date));
  const isAssigned = (s: ReportShift) => s.status === "assigned" && !!s.scribeId;

  // MET2 Division comparison.
  const div = new Map<string, DivisionRow>();
  const divRow = (id: string | null) => {
    const key = id ?? NO_DIVISION.id;
    let row = div.get(key);
    if (!row) {
      row = { id: key, name: id ? (lookup.divisions.get(id) ?? "Unknown division") : NO_DIVISION.name, total: 0, assigned: 0, fillRate: null, callOuts: 0, callOutRate: null, overtimeHours: 0, incentiveCents: 0, late: 0, noShows: 0 };
      div.set(key, row);
    }
    return row;
  };
  for (const id of lookup.divisions.keys()) divRow(id);
  for (const s of shifts) {
    const r = divRow(s.divisionId);
    r.total++;
    if (isAssigned(s)) {
      r.assigned++;
      r.overtimeHours += overtime.get(s.id) ?? 0;
      r.incentiveCents += s.incentiveCents ?? 0;
    }
  }
  for (const c of callOuts) divRow(c.divisionId).callOuts++;
  const shiftById = new Map(shifts.map((s) => [s.id, s]));
  for (const a of input.attendance ?? []) {
    const s = shiftById.get(a.shiftId);
    if (!s) continue;
    if (a.status === "late") divRow(s.divisionId).late++;
    else if (a.status === "no_show") divRow(s.divisionId).noShows++;
  }
  const divisions = [...div.values()]
    .filter((r) => r.id !== NO_DIVISION.id || r.total || r.callOuts)
    .map((r) => ({ ...r, fillRate: ratio(r.assigned, r.total), callOutRate: r.assigned ? round1((r.callOuts / r.assigned) * 100) : null, overtimeHours: round1(r.overtimeHours) }))
    .sort((a, b) => (a.id === "" ? 1 : b.id === "" ? -1 : a.name.localeCompare(b.name)));

  // MET6 Coverage per Provider: worst first, so the problem clinics lead.
  const prov = new Map<string, ProviderCoverageRow>();
  for (const s of shifts) {
    const p = lookup.providers.get(s.providerId);
    const row = prov.get(s.providerId) ?? {
      id: s.providerId,
      name: p?.name ?? "Unknown provider",
      division: p?.divisionId ? (lookup.divisions.get(p.divisionId) ?? "") : NO_DIVISION.name,
      total: 0,
      assigned: 0,
      rate: null,
    };
    row.total++;
    if (isAssigned(s)) row.assigned++;
    prov.set(s.providerId, row);
  }
  const providers = [...prov.values()]
    .map((r) => ({ ...r, rate: ratio(r.assigned, r.total) }))
    .sort((a, b) => (a.rate ?? 1) - (b.rate ?? 1) || b.total - a.total || a.name.localeCompare(b.name));

  // MET7 Call-out patterns: rate = call-outs per Shift the Scribe (or Site) had.
  const shiftsByScribe = new Map<string, number>();
  const shiftsBySite = new Map<string, number>();
  for (const s of shifts) {
    if (isAssigned(s)) shiftsByScribe.set(s.scribeId!, (shiftsByScribe.get(s.scribeId!) ?? 0) + 1);
    shiftsBySite.set(s.siteId, (shiftsBySite.get(s.siteId) ?? 0) + 1);
  }
  // A Scribe's called-out Shift is usually reassigned, so count it back in as one they had.
  for (const c of callOuts) shiftsByScribe.set(c.scribeId, (shiftsByScribe.get(c.scribeId) ?? 0) + 1);
  const count = (keyOf: (c: ReportCallOut) => string, names: Map<string, string>, denom: Map<string, number>, unknown: string): CountRow[] => {
    const m = new Map<string, number>();
    for (const c of callOuts) m.set(keyOf(c), (m.get(keyOf(c)) ?? 0) + 1);
    return [...m.entries()]
      .map(([id, n]) => ({ id, name: names.get(id) ?? unknown, count: n, shifts: denom.get(id) ?? n, rate: ratio(n, denom.get(id) ?? n) }))
      .sort((a, b) => b.count - a.count || (b.rate ?? 0) - (a.rate ?? 0) || a.name.localeCompare(b.name));
  };
  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const c of callOuts) byWeekday[weekday(c.date)]!++;

  // MET8 Overtime and incentive spend, by month of the Shift.
  const spendMap = new Map<string, SpendMonth>(monthsBetween(range.from, range.to).map((m) => [m, { month: m, overtimeHours: 0, incentiveCents: 0, incentiveShifts: 0 }]));
  for (const s of shifts) {
    if (!isAssigned(s)) continue;
    const row = spendMap.get(localDay(s.startsAt, offsetMin).slice(0, 7));
    if (!row) continue;
    row.overtimeHours += overtime.get(s.id) ?? 0;
    if (s.incentiveCents) {
      row.incentiveCents += s.incentiveCents;
      row.incentiveShifts++;
    }
  }
  const spend = [...spendMap.values()].map((r) => ({ ...r, overtimeHours: round1(r.overtimeHours) }));

  return {
    range,
    weeklyHoursLimit: input.weeklyHoursLimit,
    divisions,
    providers,
    callOuts: {
      total: callOuts.length,
      byScribe: count((c) => c.scribeId, lookup.scribes, shiftsByScribe, "Unknown scribe"),
      bySite: count((c) => c.siteId, lookup.sites, shiftsBySite, "Unknown site"),
      byWeekday,
    },
    spend,
    headcount: headcount(input.scribes, range, input.today),
  };
}

/**
 * MET9 Headcount and turnover per month. Active at month end = started on or before it and
 * not yet past their Last Day Available. A Scribe marked inactive with no Last Day Available
 * has no known leaving date, so they stop counting as active but don't count as a departure.
 */
export function headcount(scribes: ReportScribe[], range: { from: string; to: string }, today: string): HeadcountMonth[] {
  return monthsBetween(range.from, range.to).map((month) => {
    const end = monthEnd(month) < today ? monthEnd(month) : today;
    let active = 0;
    let hires = 0;
    let departures = 0;
    for (const s of scribes) {
      const start = s.startDate ?? s.createdAt.slice(0, 10);
      if (start.slice(0, 7) === month) hires++;
      if (s.lastDayAvailable && s.lastDayAvailable.slice(0, 7) === month && s.lastDayAvailable < today) departures++;
      const gone = s.lastDayAvailable ? s.lastDayAvailable < end : !s.active;
      // Compare starts with the month end, so someone added today counts whatever the time zone.
      if (start <= monthEnd(month) && !gone) active++;
    }
    return { month, active, hires, departures };
  });
}

/** MET5 Hours saved: every automated action times the minutes it would take by hand. */
export function computeRoi(log: { kind: AutomationKind; createdAt: string }[], today: string): RoiSummary {
  const byKind = Object.fromEntries(AUTOMATION_KINDS.map((k) => [k, { count: 0, hours: 0 }])) as RoiSummary["byKind"];
  const months = new Map<string, { month: string; hours: number; actions: number }>();
  let minutes = 0;
  let since: string | null = null;
  for (const r of log) {
    const min = MINUTES_SAVED_PER_AUTOMATION[r.kind];
    minutes += min;
    byKind[r.kind].count++;
    byKind[r.kind].hours += min / 60;
    const m = r.createdAt.slice(0, 7);
    const row = months.get(m) ?? { month: m, hours: 0, actions: 0 };
    row.hours += min / 60;
    row.actions++;
    months.set(m, row);
    const day = r.createdAt.slice(0, 10);
    if (!since || day < since) since = day;
  }
  for (const k of AUTOMATION_KINDS) byKind[k].hours = round1(byKind[k].hours);
  const weeks = since ? Math.max(1, (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / (7 * DAY)) : 1;
  return {
    since,
    totalHours: round1(minutes / 60),
    perWeek: since ? round1(minutes / 60 / weeks) : 0,
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).map((r) => ({ ...r, hours: round1(r.hours) })),
    byKind,
  };
}

export interface ForecastInput {
  today: string;
  weeks: number;
  /** Published, non-cancelled Shifts from today for `weeks` weeks. */
  shifts: ReportShift[];
  scribes: { id: string; name: string; lastDayAvailable: string | null }[];
  /** Approved or still-finding-coverage Time Off. */
  timeOff: { scribeId: string; startDate: string; endDate: string }[];
  offsetMin: number;
}

/** Monday of the week containing the date (matches the metrics dashboard's weeks). */
const mondayOf = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - ((weekday(day) + 6) % 7) * DAY).toISOString().slice(0, 10);

/**
 * MET3 Coverage forecast: per week, the Shifts already open plus the ones that will open because
 * their Scribe leaves first or is off that day. Each Shift counts once, in that order.
 */
export function computeForecast(input: ForecastInput): CoverageForecast {
  const lda = new Map(input.scribes.map((s) => [s.id, s.lastDayAvailable]));
  const names = new Map(input.scribes.map((s) => [s.id, s.name]));
  const weeks = new Map<string, CoverageForecast["weeks"][number]>();
  let w = mondayOf(input.today);
  for (let i = 0; i < input.weeks; i++) {
    weeks.set(w, { weekStart: w, shifts: 0, open: 0, departing: 0, timeOff: 0, expectedGaps: 0 });
    w = new Date(Date.parse(`${w}T00:00:00Z`) + 7 * DAY).toISOString().slice(0, 10);
  }
  const after = new Map<string, number>();
  for (const s of input.shifts) {
    if (s.status === "cancelled") continue;
    const day = localDay(s.startsAt, input.offsetMin);
    if (day < input.today) continue;
    const row = weeks.get(mondayOf(day));
    if (!row) continue;
    row.shifts++;
    if (s.status === "open" || !s.scribeId) {
      row.open++;
      continue;
    }
    const last = lda.get(s.scribeId);
    if (last && last < day) {
      row.departing++;
      after.set(s.scribeId, (after.get(s.scribeId) ?? 0) + 1);
      continue;
    }
    if (input.timeOff.some((t) => t.scribeId === s.scribeId && t.startDate <= day && t.endDate >= day)) row.timeOff++;
  }
  for (const r of weeks.values()) r.expectedGaps = r.open + r.departing + r.timeOff;
  return {
    asOf: input.today,
    weeks: [...weeks.values()],
    departures: [...after.entries()]
      .map(([id, n]) => ({ scribe: { id, name: names.get(id) ?? "Unknown scribe" }, lastDayAvailable: lda.get(id)!, shiftsAfter: n }))
      .sort((a, b) => a.lastDayAvailable.localeCompare(b.lastDayAvailable)),
  };
}

export interface RiskInput {
  now: number;
  /** Shifts that were opened at some point, from roughly the last 6 months, with how they ended. */
  history: ReportShift[];
  /** Open, published Shifts coming up. */
  upcoming: ReportShift[];
  lookup: Pick<Lookup, "sites" | "providers">;
  offsetMin: number;
}

const LEAD_BUCKETS = [
  { max: 48, label: "less than 2 days" },
  { max: 168, label: "2 to 7 days" },
  { max: Infinity, label: "more than a week" },
] as const;
const leadBucket = (h: number) => LEAD_BUCKETS.findIndex((b) => h < b.max);
/** How strongly the overall rate pulls on small groups (pseudo-count). */
const PRIOR = 5;

/**
 * AI6 Unfilled-risk forecast. No model: the chance an Open Shift is still unfilled at start,
 * from how often past Open Shifts at the same Site on the same weekday got filled, adjusted
 * for how close to the start it still is. Small groups lean on the overall rate.
 */
export function computeUnfilledRisk(input: RiskInput): UnfilledRisk[] {
  const done = input.history.filter((s) => s.openedAt && Date.parse(s.startsAt) < input.now && s.status !== "cancelled");
  const filled = (s: ReportShift) => s.status === "assigned" && !!s.filledAt && s.filledAt <= s.startsAt;
  const global = done.length ? done.filter(filled).length / done.length : 0.8;
  const group = new Map<string, { n: number; f: number }>();
  const lead = LEAD_BUCKETS.map(() => ({ n: 0, f: 0 }));
  for (const s of done) {
    const key = `${s.siteId}|${weekday(localDay(s.startsAt, input.offsetMin))}`;
    const g = group.get(key) ?? { n: 0, f: 0 };
    g.n++;
    if (filled(s)) g.f++;
    group.set(key, g);
    // Lead time when it was opened.
    const b = lead[leadBucket((Date.parse(s.startsAt) - Date.parse(s.openedAt!)) / HOUR)]!;
    b.n++;
    if (filled(s)) b.f++;
  }
  return input.upcoming
    .filter((s) => s.status === "open" && Date.parse(s.startsAt) > input.now)
    .map((s) => {
      const day = weekday(localDay(s.startsAt, input.offsetMin));
      const site = input.lookup.sites.get(s.siteId) ?? "Unknown site";
      const g = group.get(`${s.siteId}|${day}`) ?? { n: 0, f: 0 };
      const groupRate = (g.f + PRIOR * global) / (g.n + PRIOR);
      const bi = leadBucket((Date.parse(s.startsAt) - input.now) / HOUR);
      const b = lead[bi]!;
      const leadRate = (b.f + PRIOR * global) / (b.n + PRIOR);
      // Combine as odds relative to the overall rate, so both effects count.
      const fill = clamp(global > 0 && global < 1 ? fromOdds(odds(groupRate) * (odds(leadRate) / odds(global))) : groupRate);
      const risk = Math.round((1 - fill) * 100) / 100;
      const reasons: string[] = [];
      if (g.n) reasons.push(`${WEEKDAY_NAMES[day]}s at ${site}: ${g.f} of ${g.n} open shifts filled`);
      else if (done.length) reasons.push(`No open shifts at ${site} on ${WEEKDAY_NAMES[day]}s yet; using the overall rate (${Math.round(global * 100)}%)`);
      else reasons.push("No open shift history yet, so this is a rough guess");
      if (b.n) reasons.push(`Open shifts with ${LEAD_BUCKETS[bi]!.label} to go fill ${Math.round((b.f / b.n) * 100)}% of the time`);
      if (s.incentiveCents) reasons.push("Has a Shift Incentive");
      return {
        shiftId: s.id,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        site: { id: s.siteId, name: site },
        provider: { id: s.providerId, name: input.lookup.providers.get(s.providerId)?.name ?? "Unknown provider" },
        risk,
        level: riskLevel(risk),
        reasons,
      };
    })
    .sort((a, b) => b.risk - a.risk || a.startsAt.localeCompare(b.startsAt));
}

const odds = (p: number) => Math.min(Math.max(p, 0.01), 0.99) / (1 - Math.min(Math.max(p, 0.01), 0.99));
const fromOdds = (o: number) => o / (1 + o);
const clamp = (p: number) => Math.min(1, Math.max(0, p));
