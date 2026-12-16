/**
 * Pure metrics math, kept apart from the database so it can be unit tested.
 * Owned by workstream: Directories, documents and metrics.
 */
import {
  AUTOMATION_KINDS,
  MINUTES_SAVED_PER_AUTOMATION,
  type AutomationKind,
  type HoursRow,
  type MetricsQuery,
  type MetricsSummary,
} from "@scribe-ops/shared";

export interface ShiftFact {
  id: string;
  startsAt: string;
  endsAt: string;
  status: "assigned" | "open" | "cancelled";
  scribeId: string | null;
  siteId: string;
  providerId: string;
  openedAt: string | null;
  filledAt: string | null;
}

export interface Names {
  scribes: Map<string, string>;
  sites: Map<string, string>;
  providers: Map<string, string>;
}

const HOUR = 3_600_000;
const round1 = (n: number) => Math.round(n * 10) / 10;

export function shiftHours(s: Pick<ShiftFact, "startsAt" | "endsAt">): number {
  const h = (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / HOUR;
  return Number.isFinite(h) && h > 0 ? h : 0;
}

/** Monday of the UTC week containing the date, as YYYY-MM-DD. */
export function weekStart(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

function inRange(iso: string, range: MetricsQuery) {
  const day = iso.slice(0, 10);
  return day >= range.from && day <= range.to;
}

function tally(rows: Map<string, HoursRow>, id: string, name: string, hours: number) {
  const row = rows.get(id) ?? { id, name, hours: 0, shifts: 0 };
  row.hours += hours;
  row.shifts += 1;
  rows.set(id, row);
}

const sortHours = (rows: Map<string, HoursRow>) =>
  [...rows.values()].map((r) => ({ ...r, hours: round1(r.hours) })).sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name));

export function computeMetrics(
  range: MetricsQuery,
  allShifts: ShiftFact[],
  automationKinds: AutomationKind[],
  names: Names,
): MetricsSummary {
  const shifts = allShifts.filter((s) => s.status !== "cancelled" && inRange(s.startsAt, range));
  const assigned = shifts.filter((s) => s.status === "assigned" && s.scribeId);
  const open = shifts.filter((s) => s.status === "open");

  const byScribe = new Map<string, HoursRow>();
  const bySite = new Map<string, HoursRow>();
  for (const s of assigned) {
    const h = shiftHours(s);
    tally(byScribe, s.scribeId!, names.scribes.get(s.scribeId!) ?? "Unknown scribe", h);
    tally(bySite, s.siteId, names.sites.get(s.siteId) ?? "Unknown site", h);
  }

  const fillTimes = assigned
    .filter((s) => s.openedAt && s.filledAt)
    .map((s) => (Date.parse(s.filledAt!) - Date.parse(s.openedAt!)) / HOUR)
    .filter((h) => Number.isFinite(h) && h >= 0);
  const med = median(fillTimes);

  const weeks = new Map<string, { weekStart: string; total: number; assigned: number }>();
  for (const s of shifts) {
    const w = weekStart(s.startsAt);
    const row = weeks.get(w) ?? { weekStart: w, total: 0, assigned: 0 };
    row.total += 1;
    if (s.status === "assigned" && s.scribeId) row.assigned += 1;
    weeks.set(w, row);
  }

  const byKind = Object.fromEntries(AUTOMATION_KINDS.map((k) => [k, 0])) as Record<AutomationKind, number>;
  for (const k of automationKinds) byKind[k] += 1;
  const minutes = AUTOMATION_KINDS.reduce((sum, k) => sum + byKind[k] * MINUTES_SAVED_PER_AUTOMATION[k], 0);

  return {
    range,
    shifts: {
      total: shifts.length,
      assigned: assigned.length,
      open: open.length,
      fillRate: shifts.length ? assigned.length / shifts.length : null,
    },
    unfilled: open
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .map((s) => ({
        id: s.id,
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        site: { id: s.siteId, name: names.sites.get(s.siteId) ?? "Unknown site" },
        provider: { id: s.providerId, name: names.providers.get(s.providerId) ?? "Unknown provider" },
      })),
    hoursByScribe: sortHours(byScribe),
    hoursBySite: sortHours(bySite),
    timeToFill: {
      filled: fillTimes.length,
      medianHours: med === null ? null : round1(med),
      averageHours: fillTimes.length ? round1(fillTimes.reduce((a, b) => a + b, 0) / fillTimes.length) : null,
    },
    automation: { byKind, total: automationKinds.length, estimatedHoursSaved: round1(minutes / 60) },
    weekly: [...weeks.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
  };
}
