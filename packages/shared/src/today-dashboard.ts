/**
 * The home dashboard on Today (Ale, 2026-12-18, docs/adr/0038): what's on today, my tasks, what's
 * coming up in the next 7 days, open shifts over the next 14 days, a metrics snapshot for this
 * pay period against the last one, and today's schedule (each manager's own Google Calendar
 * plus Roster's trainings and intro meetings). Served by GET /api/ai/today/overview and
 * GET /api/ai/today/schedule. The pure rules live here so the API and the page agree.
 */
import { taskDeadline } from "./task-age";

/** How far ahead "Coming up" and the open shifts bar look. */
export const COMING_UP_DAYS = 7;
export const OPEN_AHEAD_DAYS = 14;

export type GlanceKey = "shifts" | "working" | "open" | "time_off";

export interface GlanceCounts {
  /** Shifts on today's date (not cancelled, not drafts). */
  shifts: number;
  /** Assigned Shifts running right now. */
  working: number;
  /** Shifts today still open. */
  open: number;
  /** Scribes with approved (or leave pending) time off today. */
  timeOff: number;
}

export type MyTaskState = "overdue" | "today" | "later" | "none";

export interface MyTaskRow {
  id: string;
  title: string;
  dueDate: string | null;
  dueTime: string | null;
  createdAt: string;
  /** Set when a senior role gave it to me. */
  assignedByName: string | null;
  state: MyTaskState;
}

export type ComingUpKind = "task" | "pay_cutoff" | "requirement" | "provider_start" | "provider_end" | "scribe_start" | "scribe_leaving" | "time_off";

export interface ComingUpItem {
  key: string;
  /** YYYY-MM-DD, org time zone. */
  date: string;
  kind: ComingUpKind;
  title: string;
  detail: string | null;
  link: string | null;
}

export interface OpenDay {
  date: string;
  open: number;
  total: number;
}

export type MetricKey = "fill_rate" | "call_out_rate" | "overtime" | "unfilled";

export interface MetricTile {
  key: MetricKey;
  label: string;
  value: number | null;
  previous: number | null;
  /** pct: 0..1 shown as a percent; per100: per 100 assigned shifts; hours; count. */
  unit: "pct" | "per100" | "hours" | "count";
  /** Which direction is good. */
  better: "up" | "down";
  link: string;
}

export interface PeriodRange {
  start: string;
  end: string;
}

export interface TodayOverview {
  glance: GlanceCounts;
  tasks: { rows: MyTaskRow[]; more: number };
  comingUp: ComingUpItem[];
  openAhead: OpenDay[];
  metrics: { period: PeriodRange; previous: PeriodRange; tiles: MetricTile[] };
}

export type CalendarState = "connected" | "not_connected" | "needs_permission" | "error";

export interface ScheduleItem {
  id: string;
  /** ISO instant; for all-day items the date at midnight UTC. */
  start: string;
  end: string;
  allDay: boolean;
  title: string;
  where: string | null;
  source: "google" | "roster";
  kind: "meeting" | "training" | "intro";
  link: string | null;
}

export interface TodaySchedule {
  calendar: CalendarState;
  /** The Google account read, when connected. */
  email: string | null;
  items: ScheduleItem[];
}

// ---------------------------------------------------------------------------
// Rules

/** Where an open Task stands against its deadline: overdue, due today, later, or no date. */
export function myTaskState(dueDate: string | null, dueTime: string | null, now: Date, today: string, timeZone: string): MyTaskState {
  if (!dueDate) return "none";
  if (taskDeadline(dueDate, dueTime, timeZone) < now.getTime()) return "overdue";
  return dueDate === today ? "today" : "later";
}

const STATE_ORDER: Record<MyTaskState, number> = { overdue: 0, today: 1, later: 2, none: 3 };

/** Overdue first, then due today, then later deadlines, then no date; oldest first within each. */
export function sortMyTasks<T extends Pick<MyTaskRow, "state" | "dueDate" | "dueTime" | "createdAt">>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const s = STATE_ORDER[a.state] - STATE_ORDER[b.state];
    if (s) return s;
    if (a.dueDate && b.dueDate) {
      // Same company, same zone: wall-clock order is deadline order (a date alone is due at day's end).
      const d = `${a.dueDate}T${a.dueTime ?? "24:00"}`.localeCompare(`${b.dueDate}T${b.dueTime ?? "24:00"}`);
      if (d) return d;
    }
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/** Coming up items grouped by date, in date order, the kinds in a fixed order within a day. */
export function groupComingUp(items: ComingUpItem[]): { date: string; items: ComingUpItem[] }[] {
  const order: ComingUpKind[] = ["pay_cutoff", "task", "time_off", "provider_start", "provider_end", "scribe_start", "scribe_leaving", "requirement"];
  const byDate = new Map<string, ComingUpItem[]>();
  for (const i of items) byDate.set(i.date, [...(byDate.get(i.date) ?? []), i]);
  return [...byDate.keys()]
    .sort()
    .map((date) => ({ date, items: byDate.get(date)!.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.title.localeCompare(b.title)) }));
}

/** "Today", "Tomorrow", "Monday", or "Dec 30" for dates a week or more away. */
export function dayHeading(date: string, today: string): string {
  const diff = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  const d = new Date(`${date}T12:00:00Z`);
  return d.toLocaleDateString("en-US", diff > 1 && diff < 7 ? { weekday: "long", timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" });
}

/**
 * The four snapshot numbers from a period's totals. Fill rate = assigned / total; call-out rate =
 * call-outs per 100 assigned shifts; overtime hours; unfilled = shifts with no scribe.
 */
export function snapshotValues(t: { total: number; assigned: number; callOuts: number; overtimeHours: number }): Record<MetricKey, number | null> {
  return {
    fill_rate: t.total ? t.assigned / t.total : null,
    call_out_rate: t.assigned ? (t.callOuts / t.assigned) * 100 : null,
    overtime: Math.round(t.overtimeHours * 10) / 10,
    unfilled: t.total - t.assigned,
  };
}

/** "92%", "3.4", "12.5 h", "8". Null shows as an en dash. */
export function formatMetric(value: number | null, unit: MetricTile["unit"]): string {
  if (value === null) return "–";
  switch (unit) {
    case "pct":
      return `${Math.round(value * 100)}%`;
    case "per100":
      return value.toFixed(1);
    case "hours":
      return `${Number.isInteger(value) ? value : value.toFixed(1)} h`;
    case "count":
      return String(value);
  }
}

/** The change against last period, and whether it's good: "+3 pts", "-1.2", "+4 h". Null when either side is missing or equal. */
export function metricChange(tile: Pick<MetricTile, "value" | "previous" | "unit" | "better">): { label: string; good: boolean } | null {
  if (tile.value === null || tile.previous === null) return null;
  const raw = tile.value - tile.previous;
  const diff = tile.unit === "pct" ? Math.round(raw * 100) : Math.round(raw * 10) / 10;
  if (diff === 0) return null;
  const sign = diff > 0 ? "+" : "−";
  const abs = Math.abs(diff);
  const label = tile.unit === "pct" ? `${sign}${abs} pts` : tile.unit === "hours" ? `${sign}${abs} h` : `${sign}${abs}`;
  return { label, good: tile.better === "up" ? diff > 0 : diff < 0 };
}

/** The 14-day bar: a level per day so far-off gaps stand out. 0 none, 1 some, 2 a third or more open. */
export function openLevel(d: OpenDay): 0 | 1 | 2 {
  if (!d.open) return 0;
  return d.total && d.open / d.total >= 1 / 3 ? 2 : 1;
}
