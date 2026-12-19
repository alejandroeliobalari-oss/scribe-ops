/**
 * Shift calendar and Weekly Pattern helpers shared by the api and web.
 * Owned by workstream: Shift calendar and weekly patterns.
 *
 * Times: a Weekly Pattern stores wall-clock times ("08:00") in its Site's
 * timezone; a Shift stores UTC instants. These helpers convert between them
 * without a date library, using Intl, so they run in Workers and browsers.
 */
import { z } from "zod";
import { FillMode, IncentiveCents, IncentiveNote } from "./domain";
import { dateFormat } from "./intl";

/** How far ahead the generator materialises Shifts from Weekly Patterns. */
export const GENERATION_WEEKS = 8;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const isoDateTime = z.string().datetime({ offset: true });

/** Query for the admin calendar: a date range plus optional filters. */
export const ShiftQuery = z.object({
  from: isoDateTime,
  to: isoDateTime,
  siteId: z.string().optional(),
  providerId: z.string().optional(),
  /** A scribe id, or "open" for Shifts with no Scribe. */
  scribeId: z.string().optional(),
});
export type ShiftQuery = z.infer<typeof ShiftQuery>;

/** Admin edit of a single Shift. Any edit to a generated Shift makes it an exception. */
export const ShiftPatch = z
  .object({
    providerId: z.string().min(1),
    siteId: z.string().min(1),
    scribeId: z.string().min(1).nullable(),
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    fillMode: FillMode,
    notes: z.string().nullable(),
    incentiveCents: IncentiveCents.nullable(),
    incentiveNote: IncentiveNote.nullable(),
    precharted: z.boolean(),
    /** Virtual (remote) Shift (SCH6). */
    remote: z.boolean(),
    /** Overrides of the Provider's language and gender preference for this Shift; null = the Provider's. */
    language: z.string().trim().max(40).nullable(),
    genderPreference: z.enum(["female", "male"]).nullable(),
    /** "cancelled" cancels the Shift; "active" restores it (status follows scribeId). */
    state: z.enum(["active", "cancelled"]),
    /** With state "cancelled": why (Provider cancellations, packages/shared/src/cancellations.ts). */
    cancelReason: z.enum(["provider_cancelled", "provider_out", "site_closed", "holiday", "other"]),
    /** With state "cancelled": when the Provider or clinic told us. Defaults to now for a Provider cancellation. */
    cancelNoticeAt: z.string().datetime({ offset: true }).nullable(),
  })
  .partial();
export type ShiftPatch = z.infer<typeof ShiftPatch>;

/** A Shift row with the names the calendar shows. */
export interface ShiftView {
  id: string;
  providerId: string;
  providerName: string;
  siteId: string;
  siteName: string;
  siteTimezone: string;
  scribeId: string | null;
  scribeName: string | null;
  startsAt: string;
  endsAt: string;
  status: "assigned" | "open" | "cancelled";
  fillMode: "request" | "first_claim";
  patternId: string | null;
  isException: boolean;
  notes: string | null;
  incentiveCents: number | null;
  incentiveNote: string | null;
  precharted: boolean;
  /** This Shift's own overrides (null = the Provider's), and the Provider's. */
  language: string | null;
  genderPreference: "female" | "male" | null;
  providerLanguage: string | null;
  providerGenderPreference: "female" | "male" | null;
  personalIncentiveCents: number | null;
  postNote: string | null;
  timeOffRequestId: string | null;
  postedAt: string | null;
  /** Not yet published to Scribes (docs/adr/0013). */
  draft: boolean;
  /** The Closure that cancelled this Shift, if one did. */
  closureId: string | null;
  /** Why a cancelled Shift was cancelled; null for active Shifts and older cancellations. */
  cancelReason: "provider_cancelled" | "provider_out" | "site_closed" | "holiday" | "other" | null;
  /** When the Provider told us (Provider cancellations); null when not recorded. */
  cancelNoticeAt: string | null;
  cancelledAt: string | null;
  /** Virtual (remote) Shift (SCH6, docs/adr/0025). */
  remote: boolean;
}

/** A Weekly Pattern with the names the patterns list shows. */
export interface WeeklyPatternView {
  id: string;
  providerId: string;
  providerName: string;
  siteId: string;
  siteName: string;
  scribeId: string | null;
  scribeName: string | null;
  weekdays: number[];
  repeat: "weekly" | "monthly";
  everyWeeks: number;
  monthWeeks: number[];
  startTime: string;
  endTime: string;
  validFrom: string;
  validUntil: string | null;
  /** Virtual (remote): every Shift it makes is remote (SCH6). */
  remote: boolean;
}

/** Choices for the calendar filters and edit forms (admin only). */
export interface CalendarLookups {
  sites: { id: string; name: string; timezone: string }[];
  /** specialty: for the shift hover card (CAL5). */
  providers: { id: string; name: string; siteIds: string[]; specialty?: string | null }[];
  /** phone: for the shift hover card (CAL5); managers only, like the rest of the lookups. */
  scribes: { id: string; name: string; siteIds: string[]; active: boolean; phone?: string | null }[];
}

export const GenerateResult = z.object({ created: z.number(), updated: z.number(), removed: z.number() });
export type GenerateResult = z.infer<typeof GenerateResult>;

export const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

// ---------------------------------------------------------------------------
// Date helpers (dates are "YYYY-MM-DD" strings; arithmetic is done in UTC).

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The Monday on or before the date. */
export function startOfWeek(date: string): string {
  return addDays(date, -((weekdayOf(date) + 6) % 7));
}

const partsCache = new Map<string, Intl.DateTimeFormat>();
function fmt(timeZone: string): Intl.DateTimeFormat {
  let f = partsCache.get(timeZone);
  if (!f) {
    f = dateFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsCache.set(timeZone, f);
  }
  return f;
}

/**
 * Wall-clock parts of an instant in a timezone. Remembered (docs/performance.md): ranking
 * candidates and checking warnings ask for the same few hundred Shift times thousands of times
 * per request, and formatToParts is the slow part. Don't change the returned object.
 */
export function zonedParts(instant: Date | string, timeZone: string): ZonedParts {
  const key = `${typeof instant === "string" ? instant : instant.getTime()}|${timeZone}`;
  const hit = zonedCache.get(key);
  if (hit) return hit;
  const p: Record<string, string> = {};
  for (const part of fmt(timeZone).formatToParts(new Date(instant))) p[part.type] = part.value;
  const out: ZonedParts = {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
    seconds: Number(p.second),
  };
  if (zonedCache.size >= ZONED_CACHE_MAX) zonedCache.clear();
  zonedCache.set(key, out);
  return out;
}
export interface ZonedParts {
  readonly date: string;
  readonly time: string;
  readonly seconds: number;
}
const ZONED_CACHE_MAX = 20_000;
const zonedCache = new Map<string, ZonedParts>();

/** Local time ("HH:MM") of an instant in a timezone. */
export function localTime(instant: Date | string, timeZone: string): string {
  return zonedParts(instant, timeZone).time;
}

function offsetMs(utcMs: number, timeZone: string): number {
  const p = zonedParts(new Date(utcMs), timeZone);
  const asUtc = Date.parse(`${p.date}T${p.time}:${String(p.seconds).padStart(2, "0")}Z`);
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

/**
 * The UTC instant (ISO string) of a wall-clock date and time in a timezone.
 * A time skipped by a DST jump resolves to the instant after the gap.
 */
export function zonedTimeToUtc(date: string, time: string, timeZone: string): string {
  const naive = Date.parse(`${date}T${time}:00Z`);
  let guess = naive - offsetMs(naive, timeZone);
  const second = naive - offsetMs(guess, timeZone);
  if (second !== guess) guess = second;
  return new Date(guess).toISOString();
}

// ---------------------------------------------------------------------------
// Weekly Pattern expansion

export interface PatternLike {
  weekdays: number[];
  /** Missing means "weekly" every week (older rows and callers). */
  repeat?: "weekly" | "monthly";
  everyWeeks?: number;
  monthWeeks?: number[];
  startTime: string;
  endTime: string;
  validFrom: string;
  validUntil: string | null;
}

export interface Occurrence {
  /** The Site-local date the Shift starts on. */
  date: string;
  startsAt: string;
  endsAt: string;
}

/**
 * The Shifts a Weekly Pattern generates for Site-local dates from..to (inclusive).
 * An end time at or before the start time runs past midnight into the next day.
 */
export function expandPattern(p: PatternLike, timeZone: string, from: string, to: string): Occurrence[] {
  const out: Occurrence[] = [];
  const start = p.validFrom > from ? p.validFrom : from;
  const end = p.validUntil && p.validUntil < to ? p.validUntil : to;
  const overnight = p.endTime <= p.startTime;
  const matches = patternMatcher(p);
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (!matches(d)) continue;
    out.push({
      date: d,
      startsAt: zonedTimeToUtc(d, p.startTime, timeZone),
      endsAt: zonedTimeToUtc(overnight ? addDays(d, 1) : d, p.endTime, timeZone),
    });
  }
  return out;
}

/** 1..5: which occurrence of its weekday the date is in its month (the 1st Tuesday, the 2nd Tuesday...). */
export function weekOfMonth(date: string): number {
  return Math.floor((Number(date.slice(8, 10)) - 1) / 7) + 1;
}

/** True when no later date in the same month falls on the same weekday. */
export function isLastOfMonth(date: string): boolean {
  return addDays(date, 7).slice(5, 7) !== date.slice(5, 7);
}

/** Whole weeks between the Monday-starting weeks of two dates. */
function weeksBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${startOfWeek(b)}T00:00:00Z`) - Date.parse(`${startOfWeek(a)}T00:00:00Z`)) / (7 * 86400000));
}

/** Whether a Pattern has a Shift on a date (ignoring validFrom/validUntil). */
export function patternMatcher(p: Pick<PatternLike, "weekdays" | "repeat" | "everyWeeks" | "monthWeeks" | "validFrom">): (date: string) => boolean {
  const days = new Set(p.weekdays);
  if (p.repeat === "monthly") {
    const weeks = new Set(p.monthWeeks ?? []);
    return (d) => days.has(weekdayOf(d)) && (weeks.has(weekOfMonth(d)) || (weeks.has(-1) && isLastOfMonth(d)));
  }
  const every = Math.max(1, p.everyWeeks ?? 1);
  return (d) => days.has(weekdayOf(d)) && (every === 1 || weeksBetween(p.validFrom, d) % every === 0);
}

const ORDINAL: Record<number, string> = { 1: "1st", 2: "2nd", 3: "3rd", 4: "4th", 5: "5th", [-1]: "last" };
const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

function joinAnd(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * How a Pattern repeats, for lists: "Mon, Wed, Fri", "Every other week: Tue",
 * "2nd and 4th Tuesday of the month", "Last Friday of the month".
 */
export function describeRepeat(p: Pick<PatternLike, "weekdays" | "repeat" | "everyWeeks" | "monthWeeks">): string {
  if (p.repeat === "monthly") {
    const weeks = [...new Set(p.monthWeeks ?? [])].sort((a, b) => (a === -1 ? 9 : a) - (b === -1 ? 9 : b));
    const days = [...new Set(p.weekdays)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    const dayNames = days.length === 1 ? WEEKDAY_LONG[days[0]!] : days.map((d) => WEEKDAY_SHORT[d]).join(", ");
    const text = `${joinAnd(weeks.map((w) => ORDINAL[w] ?? `${w}th`))} ${dayNames} of the month`;
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  const every = p.everyWeeks ?? 1;
  const days = describeWeekdays(p.weekdays);
  if (every === 1) return days;
  return `${every === 2 ? "Every other week" : `Every ${every} weeks`}: ${days}`;
}

/** "Mon, Wed, Fri" or "Weekdays" / "Every day". */
export function describeWeekdays(weekdays: number[]): string {
  const s = [...new Set(weekdays)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (s.length === 7) return "Every day";
  if (s.length === 5 && s.every((d) => d >= 1 && d <= 5)) return "Weekdays";
  return s.map((d) => WEEKDAY_SHORT[d]).join(", ");
}

// ---------------------------------------------------------------------------
// Splitting a Shift (shared by partial-day time off, OFF2, and partial pickups, OPE11).

/** Shortest piece a split may leave, so nobody gets a 5-minute Shift. */
export const MIN_SPLIT_MINUTES = 30;

export type SplitProblem = "outside_shift" | "whole_shift" | "too_short";

export interface SplitRanges {
  /** The part before the piece asked for, if any. */
  before: { startsAt: string; endsAt: string } | null;
  /** The piece asked for. */
  part: { startsAt: string; endsAt: string };
  /** The part after it, if any. */
  after: { startsAt: string; endsAt: string } | null;
}

/**
 * Cuts a Shift [startsAt, endsAt) around the piece [part.startsAt, part.endsAt). Times are ISO
 * instants. The piece must lie inside the Shift, be smaller than it, and every resulting piece
 * must be at least MIN_SPLIT_MINUTES long.
 */
export function splitRanges(
  shift: { startsAt: string; endsAt: string },
  part: { startsAt: string; endsAt: string },
  minMinutes: number = MIN_SPLIT_MINUTES,
): SplitRanges | { problem: SplitProblem } {
  const s = Date.parse(shift.startsAt);
  const e = Date.parse(shift.endsAt);
  const ps = Date.parse(part.startsAt);
  const pe = Date.parse(part.endsAt);
  if (!(ps >= s && pe <= e && pe > ps)) return { problem: "outside_shift" };
  if (ps === s && pe === e) return { problem: "whole_shift" };
  const min = minMinutes * 60_000;
  const iso = (t: number) => new Date(t).toISOString();
  const before = ps > s ? { startsAt: iso(s), endsAt: iso(ps) } : null;
  const after = pe < e ? { startsAt: iso(pe), endsAt: iso(e) } : null;
  if (pe - ps < min || (before && ps - s < min) || (after && e - pe < min)) return { problem: "too_short" };
  return { before, part: { startsAt: iso(ps), endsAt: iso(pe) }, after };
}
