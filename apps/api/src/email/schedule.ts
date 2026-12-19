/** Shift Reminder timing. Pure functions, no I/O. */
import { dateFormat } from "@scribe-ops/shared";

/** Wall-clock parts of an instant in a time zone. */
export function localParts(ms: number, timeZone: string) {
  const parts = Object.fromEntries(
    dateFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

function nextDate(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** True when, at the site, the Shift is tomorrow and it is at or past the reminder hour today. */
export function reminderDue(shiftStartsAt: string, now: number, timeZone: string, reminderHour: number): boolean {
  const today = localParts(now, timeZone);
  const shiftDay = localParts(Date.parse(shiftStartsAt), timeZone).date;
  return shiftDay === nextDate(today.date) && today.hour >= reminderHour;
}
