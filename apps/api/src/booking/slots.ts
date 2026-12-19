/** Booking Link slot maths. Pure functions, no I/O. */
import { dateFormat } from "@scribe-ops/shared";
import type { EmailSettingsInput } from "@scribe-ops/shared";

type Availability = Pick<
  EmailSettingsInput,
  "bookingWeekdays" | "bookingStartTime" | "bookingEndTime" | "bookingTimezone" | "meetingMinutes" | "bookingHorizonDays" | "bookingMinNoticeHours"
>;

export interface Interval {
  start: number;
  end: number;
}

/** Offset (ms) of a time zone from UTC at an instant: local wall time minus UTC. */
export function tzOffsetMs(ms: number, timeZone: string): number {
  const p = Object.fromEntries(
    dateFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** UTC instant of a wall-clock date and time in a time zone. */
export function zonedTimeToUtc(date: string, time: string, timeZone: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const [hh, mm] = time.split(":").map(Number) as [number, number];
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let guess = wall - tzOffsetMs(wall, timeZone);
  // Second pass handles instants near a DST change.
  guess = wall - tzOffsetMs(guess, timeZone);
  return guess;
}

function localDate(ms: number, timeZone: string): string {
  return dateFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

/** Start times (ISO, UTC) of free Intro Meeting slots, given the Admin's busy intervals. */
export function computeSlots(settings: Availability, now: number, busy: Interval[]): string[] {
  const tz = settings.bookingTimezone;
  const len = settings.meetingMinutes * 60_000;
  const earliest = now + settings.bookingMinNoticeHours * 3_600_000;
  const out: string[] = [];
  const today = localDate(now, tz);
  for (let i = 0; i <= settings.bookingHorizonDays; i++) {
    const day = addDays(today, i);
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (!settings.bookingWeekdays.includes(weekday)) continue;
    const dayStart = zonedTimeToUtc(day, settings.bookingStartTime, tz);
    const dayEnd = zonedTimeToUtc(day, settings.bookingEndTime, tz);
    for (let start = dayStart; start + len <= dayEnd; start += len) {
      if (start < earliest) continue;
      const slot = { start, end: start + len };
      if (busy.some((b) => overlaps(slot, b))) continue;
      out.push(new Date(start).toISOString());
    }
  }
  return out;
}

/** Window that computeSlots looks at, for the free/busy query. */
export function slotWindow(settings: Availability, now: number): { timeMin: string; timeMax: string } {
  return {
    timeMin: new Date(now).toISOString(),
    timeMax: new Date(now + (settings.bookingHorizonDays + 2) * 86_400_000).toISOString(),
  };
}
