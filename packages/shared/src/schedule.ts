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
    /** "cancelled" cancels the Shift; "active" restores it (status follows scribeId). */
    state: z.enum(["active", "cancelled"]),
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
  startTime: string;
  endTime: string;
  validFrom: string;
  validUntil: string | null;
}

/** Choices for the calendar filters and edit forms (admin only). */
export interface CalendarLookups {
  sites: { id: string; name: string; timezone: string }[];
  providers: { id: string; name: string; siteIds: string[] }[];
  scribes: { id: string; name: string; siteIds: string[]; active: boolean }[];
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
    f = new Intl.DateTimeFormat("en-US", {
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

/** Wall-clock parts of an instant in a timezone. */
export function zonedParts(instant: Date | string, timeZone: string) {
  const p: Record<string, string> = {};
  for (const part of fmt(timeZone).formatToParts(new Date(instant))) p[part.type] = part.value;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
    seconds: Number(p.second),
  };
}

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
  const days = new Set(p.weekdays);
  const overnight = p.endTime <= p.startTime;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (!days.has(weekdayOf(d))) continue;
    out.push({
      date: d,
      startsAt: zonedTimeToUtc(d, p.startTime, timeZone),
      endsAt: zonedTimeToUtc(overnight ? addDays(d, 1) : d, p.endTime, timeZone),
    });
  }
  return out;
}

/** "Mon, Wed, Fri" or "Weekdays" / "Every day". */
export function describeWeekdays(weekdays: number[]): string {
  const s = [...new Set(weekdays)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (s.length === 7) return "Every day";
  if (s.length === 5 && s.every((d) => d >= 1 && d <= 5)) return "Weekdays";
  return s.map((d) => WEEKDAY_SHORT[d]).join(", ");
}
