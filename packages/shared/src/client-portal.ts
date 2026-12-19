/**
 * Client logins and the client metrics dashboard (docs/adr/0036).
 *
 * A Client login is a read-only person at a Client (e.g. a practice manager at University of
 * Miami). They see only metrics for their own Client: how many scribe hours their Providers got,
 * which Providers, Divisions and departments lean on scribes most, coverage, fill rate and
 * on-time starts, by day, week and month. Ale chose "metrics only" (2026-12-18): no Scribe
 * names, pay, attendance points, personal details or anything near patient data.
 *
 * Everything is computed from Roster's own Shifts and clock-ins; no AI writes numbers.
 */
import { z } from "zod";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Client logins (managed on the Clients page by senior roles).

export const ClientLoginInput = z.object({
  name: z.string().trim().min(1, "Add their name.").max(120),
  email: z.string().trim().toLowerCase().email("Enter a work email."),
});
export type ClientLoginInput = z.infer<typeof ClientLoginInput>;

export const ClientLoginView = z.object({
  userId: id,
  name: z.string(),
  email: z.string(),
  /** False until they first sign in with Google. */
  hasSignedIn: z.boolean(),
  invitedAt: z.string().nullable(),
});
export type ClientLoginView = z.infer<typeof ClientLoginView>;

// ---------------------------------------------------------------------------
// Dashboard query and result.

export const CLIENT_RANGE_PRESETS = ["this_month", "last_month", "month", "last_3_months", "last_6_months", "this_year", "last_12_months", "custom"] as const;
export const ClientRangePreset = z.enum(CLIENT_RANGE_PRESETS);
export type ClientRangePreset = z.infer<typeof ClientRangePreset>;
export const CLIENT_RANGE_LABELS: Record<ClientRangePreset, string> = {
  this_month: "This month",
  last_month: "Last month",
  month: "Pick a month",
  last_3_months: "Last 3 months",
  last_6_months: "Last 6 months",
  this_year: "This year",
  last_12_months: "Last 12 months",
  custom: "Custom dates",
};

const isoMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "YYYY-MM");

export const ClientDashboardQuery = z
  .object({ preset: ClientRangePreset.default("last_3_months"), from: isoDate.optional(), to: isoDate.optional(), month: isoMonth.optional() })
  .refine((q) => q.preset !== "custom" || (q.from && q.to && q.from <= q.to), { message: "Pick a start and end date." })
  .refine((q) => q.preset !== "month" || !!q.month, { message: "Pick a month." });
export type ClientDashboardQuery = z.infer<typeof ClientDashboardQuery>;

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const monthStart = (date: string, back = 0) => {
  const [y, m] = date.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10);
};
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;

/**
 * The dates a preset covers, never past today (hours not worked yet aren't delivered), and the
 * period just before it of the same length, for "vs previous period". Custom ranges longer than
 * two years are cut to the last two years.
 */
export function clientRange(q: { preset: ClientRangePreset; from?: string; to?: string; month?: string }, today: string): { from: string; to: string; previous: { from: string; to: string } } {
  let from: string;
  let to = today;
  switch (q.preset) {
    case "this_month":
      from = monthStart(today);
      break;
    case "last_month":
      from = monthStart(today, 1);
      to = addDays(monthStart(today), -1);
      break;
    case "last_3_months":
      from = monthStart(today, 2);
      break;
    case "last_6_months":
      from = monthStart(today, 5);
      break;
    case "last_12_months":
      from = monthStart(today, 11);
      break;
    case "this_year":
      from = `${today.slice(0, 4)}-01-01`;
      break;
    case "month": {
      // CLI5 (docs/adr/0046): any whole month, compared with the whole month before it.
      const m = q.month && `${q.month}-01` <= today ? q.month : today.slice(0, 7);
      from = `${m}-01`;
      const end = addDays(monthStart(from, -1), -1);
      to = end < today ? end : today;
      return { from, to, previous: { from: monthStart(from, 1), to: addDays(from, -1) } };
    }
    case "custom":
      from = q.from ?? today;
      to = q.to && q.to < today ? q.to : today;
      if (from > to) from = to;
      if (daysBetween(from, to) > 731) from = addDays(to, -730);
      break;
  }
  const len = daysBetween(from, to);
  const prevTo = addDays(from, -1);
  return { from, to, previous: { from: addDays(prevTo, -(len - 1)), to: prevTo } };
}

export const ClientTotals = z.object({
  /** Scribe hours delivered: scheduled length of every covered Shift. */
  hours: z.number(),
  /** Shifts with a Scribe. */
  covered: z.number().int(),
  /** Shifts the Client's Providers needed a Scribe for (covered + left open). */
  requested: z.number().int(),
  /** covered / requested, 0..1. */
  coverage: z.number().nullable(),
  /** Shifts that opened (call-out, time off, new Provider...) and how many of those were filled. */
  openedShifts: z.number().int(),
  filledShifts: z.number().int(),
  /** filled / opened, 0..1. */
  fillRate: z.number().nullable(),
  /** Covered Shifts with a clock-in that started on time (within the grace minutes), 0..1. */
  onTimeRate: z.number().nullable(),
  /** Covered Shifts with a clock-in record (the base for onTimeRate). */
  onTimeBase: z.number().int(),
  /** Providers who had a Scribe at least once. */
  providers: z.number().int(),
  /** Distinct Scribes who worked for this Client (a count only, never names). */
  scribes: z.number().int(),
  /** Average scribe hours per week and per clinic day (a day with at least one covered Shift). */
  hoursPerWeek: z.number(),
  hoursPerClinicDay: z.number().nullable(),
  /** Days with at least one covered Shift. */
  clinicDays: z.number().int(),
});
export type ClientTotals = z.infer<typeof ClientTotals>;

const Point = z.object({ key: z.string(), label: z.string(), hours: z.number(), covered: z.number().int(), requested: z.number().int() });
export type ClientPoint = z.infer<typeof Point>;

const Breakdown = z.object({
  id: z.string(),
  name: z.string(),
  hours: z.number(),
  covered: z.number().int(),
  requested: z.number().int(),
  coverage: z.number().nullable(),
  /** Share of the Client's scribe hours, 0..1. */
  share: z.number(),
});
export type ClientBreakdown = z.infer<typeof Breakdown>;

export const ClientDashboard = z.object({
  client: z.object({ id, name: z.string() }),
  range: z.object({ from: isoDate, to: isoDate }),
  previousRange: z.object({ from: isoDate, to: isoDate }),
  generatedOn: isoDate,
  totals: ClientTotals,
  previous: ClientTotals,
  series: z.object({ day: z.array(Point), week: z.array(Point), month: z.array(Point) }),
  byProvider: z.array(Breakdown.extend({ department: z.string().nullable(), division: z.string().nullable(), hoursPerWeek: z.number() })),
  byDivision: z.array(Breakdown.extend({ providers: z.number().int() })),
  byDepartment: z.array(Breakdown.extend({ providers: z.number().int() })),
  bySite: z.array(Breakdown),
  /** Average scribe hours on each weekday (0 = Sunday) across the range. */
  byWeekday: z.array(z.object({ weekday: z.number().int().min(0).max(6), label: z.string(), avgHours: z.number(), covered: z.number().int() })),
  /** The monthly summary for business reviews. */
  months: z.array(
    z.object({
      month: z.string(),
      label: z.string(),
      hours: z.number(),
      covered: z.number().int(),
      requested: z.number().int(),
      coverage: z.number().nullable(),
      onTimeRate: z.number().nullable(),
      providers: z.number().int(),
    }),
  ),
});
export type ClientDashboard = z.infer<typeof ClientDashboard>;

// ---------------------------------------------------------------------------
// The computation. Pure: the API loads facts, this shapes them.

export interface ClientShiftFact {
  /** Org-local date of the Shift. */
  date: string;
  startsAt: string;
  endsAt: string;
  status: "assigned" | "open" | "cancelled";
  scribeId: string | null;
  providerId: string;
  siteId: string;
  divisionId: string | null;
  openedAt: string | null;
  /** The clock-in result for this Shift, when there is one. */
  attendance: "present" | "late" | "no_show" | "excused" | null;
}

export interface ClientNames {
  providers: Map<string, { name: string; department: string | null }>;
  sites: Map<string, string>;
  divisions: Map<string, string>;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const round1 = (n: number) => Math.round(n * 10) / 10;
const ratio = (a: number, b: number) => (b ? a / b : null);
const hoursOf = (f: Pick<ClientShiftFact, "startsAt" | "endsAt">) => Math.max(0, (Date.parse(f.endsAt) - Date.parse(f.startsAt)) / 3_600_000);
const isCovered = (f: ClientShiftFact) => f.status === "assigned" && !!f.scribeId;
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
/** Monday of the date's week. */
export const mondayOf = (date: string) => addDays(date, -((weekdayOf(date) + 6) % 7));
const dayLabel = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8))}`;
const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;

/** Shifts that count: cancelled Shifts were never needed. */
const needed = (facts: readonly ClientShiftFact[]) => facts.filter((f) => f.status !== "cancelled");

export function clientTotals(all: readonly ClientShiftFact[], range: { from: string; to: string }): ClientTotals {
  const facts = needed(all);
  const covered = facts.filter(isCovered);
  const hours = covered.reduce((n, f) => n + hoursOf(f), 0);
  const opened = facts.filter((f) => !!f.openedAt);
  const filled = opened.filter(isCovered);
  const clocked = covered.filter((f) => f.attendance === "present" || f.attendance === "late" || f.attendance === "no_show");
  const onTime = clocked.filter((f) => f.attendance === "present");
  const clinicDays = new Set(covered.map((f) => f.date)).size;
  const weeks = daysBetween(range.from, range.to) / 7;
  return {
    hours: round1(hours),
    covered: covered.length,
    requested: facts.length,
    coverage: ratio(covered.length, facts.length),
    openedShifts: opened.length,
    filledShifts: filled.length,
    fillRate: ratio(filled.length, opened.length),
    onTimeRate: ratio(onTime.length, clocked.length),
    onTimeBase: clocked.length,
    providers: new Set(covered.map((f) => f.providerId)).size,
    scribes: new Set(covered.map((f) => f.scribeId!)).size,
    hoursPerWeek: round1(weeks > 0 ? hours / weeks : 0),
    hoursPerClinicDay: clinicDays ? round1(hours / clinicDays) : null,
    clinicDays,
  };
}

function series(facts: readonly ClientShiftFact[], keys: string[], keyOf: (date: string) => string, label: (key: string) => string): ClientPoint[] {
  const by = new Map(keys.map((k) => [k, { key: k, label: label(k), hours: 0, covered: 0, requested: 0 }]));
  for (const f of facts) {
    const p = by.get(keyOf(f.date));
    if (!p) continue;
    p.requested++;
    if (isCovered(f)) {
      p.covered++;
      p.hours += hoursOf(f);
    }
  }
  return [...by.values()].map((p) => ({ ...p, hours: round1(p.hours) }));
}

function breakdown(facts: readonly ClientShiftFact[], keyOf: (f: ClientShiftFact) => string, totalHours: number) {
  const by = new Map<string, { hours: number; covered: number; requested: number; providers: Set<string>; facts: ClientShiftFact[] }>();
  for (const f of facts) {
    const k = keyOf(f);
    const row = by.get(k) ?? { hours: 0, covered: 0, requested: 0, providers: new Set<string>(), facts: [] };
    row.requested++;
    row.facts.push(f);
    if (isCovered(f)) {
      row.covered++;
      row.hours += hoursOf(f);
      row.providers.add(f.providerId);
    }
    by.set(k, row);
  }
  return [...by.entries()]
    .map(([k, r]) => ({ id: k, hours: round1(r.hours), covered: r.covered, requested: r.requested, coverage: ratio(r.covered, r.requested), share: totalHours ? r.hours / totalHours : 0, providers: r.providers.size, facts: r.facts }))
    .sort((a, b) => b.hours - a.hours || b.requested - a.requested || a.id.localeCompare(b.id));
}

export function buildClientDashboard(a: {
  client: { id: string; name: string };
  range: { from: string; to: string };
  previousRange: { from: string; to: string };
  today: string;
  facts: readonly ClientShiftFact[];
  previousFacts: readonly ClientShiftFact[];
  names: ClientNames;
}): ClientDashboard {
  const facts = needed(a.facts);
  const totals = clientTotals(facts, a.range);
  const totalHours = facts.filter(isCovered).reduce((n, f) => n + hoursOf(f), 0);
  const weeks = daysBetween(a.range.from, a.range.to) / 7;

  const days: string[] = [];
  for (let d = a.range.from; d <= a.range.to; d = addDays(d, 1)) days.push(d);
  const weekKeys = [...new Set(days.map(mondayOf))];
  const monthKeys = [...new Set(days.map((d) => d.slice(0, 7)))];

  const NONE = "__none";
  const byProvider = breakdown(facts, (f) => f.providerId, totalHours).map(({ facts: _f, providers: _p, ...r }) => {
    const p = a.names.providers.get(r.id);
    const divId = facts.find((f) => f.providerId === r.id)?.divisionId ?? null;
    return {
      ...r,
      name: p?.name ?? "Provider",
      department: p?.department ?? null,
      division: divId ? (a.names.divisions.get(divId) ?? null) : null,
      hoursPerWeek: round1(weeks > 0 ? r.hours / weeks : 0),
    };
  });
  const byDivision = breakdown(facts, (f) => f.divisionId ?? NONE, totalHours).map(({ facts: _f, ...r }) => ({
    ...r,
    id: r.id === NONE ? "none" : r.id,
    name: r.id === NONE ? "No division" : (a.names.divisions.get(r.id) ?? "Division"),
  }));
  const byDepartment = breakdown(facts, (f) => a.names.providers.get(f.providerId)?.department?.trim() || NONE, totalHours).map(({ facts: _f, ...r }) => ({
    ...r,
    id: r.id === NONE ? "none" : r.id,
    name: r.id === NONE ? "Not set" : r.id,
  }));
  const bySite = breakdown(facts, (f) => f.siteId, totalHours).map(({ facts: _f, providers: _p, ...r }) => ({ ...r, name: a.names.sites.get(r.id) ?? "Site" }));

  // Weekday averages: hours on that weekday / how many of that weekday the range has.
  const weekdayCount = [0, 0, 0, 0, 0, 0, 0];
  for (const d of days) weekdayCount[weekdayOf(d)]!++;
  const wd = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ weekday: i, label: WEEKDAYS[i]!, hours: 0, covered: 0 }));
  for (const f of facts.filter(isCovered)) {
    const w = wd[weekdayOf(f.date)]!;
    w.hours += hoursOf(f);
    w.covered++;
  }
  const byWeekday = [1, 2, 3, 4, 5, 6, 0].map((i) => {
    const w = wd[i]!;
    return { weekday: i, label: w.label, avgHours: round1(weekdayCount[i] ? w.hours / weekdayCount[i]! : 0), covered: w.covered };
  });

  const months = monthKeys.map((m) => {
    const mf = facts.filter((f) => f.date.slice(0, 7) === m);
    const t = clientTotals(mf, { from: a.range.from, to: a.range.to });
    return { month: m, label: monthLabel(m), hours: t.hours, covered: t.covered, requested: t.requested, coverage: t.coverage, onTimeRate: t.onTimeRate, providers: t.providers };
  });

  return {
    client: a.client,
    range: a.range,
    previousRange: a.previousRange,
    generatedOn: a.today,
    totals,
    previous: clientTotals(a.previousFacts, a.previousRange),
    series: {
      day: series(facts, days, (d) => d, dayLabel),
      week: series(facts, weekKeys, mondayOf, (k) => `Week of ${dayLabel(k)}`),
      month: series(facts, monthKeys, (d) => d.slice(0, 7), monthLabel),
    },
    byProvider,
    byDivision,
    byDepartment,
    bySite,
    byWeekday,
    months,
  };
}
