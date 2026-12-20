/**
 * One "today" across Roster (UI round 3, TDY3), per company (multi-company M2, docs/adr/0068).
 * Today, the Calendar, the scribe portal and every job read the date in the company's own time
 * zone (orgs.timezone), so two pages never disagree about what day it is when a manager's device
 * is set to another zone or it's late at night, and a Pacific company's 7 am is its own 7 am.
 *
 * Every helper takes the zone: there is no hidden default. The API loads it with orgZone()
 * (apps/api/src/org-zone.ts); the web app reads it from /api/me (apps/web/src/lib/org-zone.ts).
 *
 * Kept free of zod and the domain schemas (no ./open-shifts import): the web app's start-up code
 * reads "today" through here, and the start-up size budget (docs/performance.md) counts it.
 */
import { dateFormat } from "./intl";
import { tzLabel } from "./time-zone";

/** YYYY-MM-DD in the company's time zone. */
export function orgToday(timeZone: string, now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD (same as localDate in ./open-shifts).
  return dateFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Hour of the day (0 to 23) in the company's time zone. */
export function orgHour(timeZone: string, now: Date = new Date()): number {
  const h = dateFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now);
  return Number(h) % 24;
}

/** Short name of a time zone at a moment, e.g. "EST" or "PST". */
export function zoneAbbreviation(timeZone: string, at: Date = new Date()): string {
  const part = dateFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName");
  return part?.value ?? timeZone;
}

/**
 * When the device's zone differs from the company's: a note for the page, e.g.
 * "Dates and 'today' follow Pacific time (PST)." Null when they're the same.
 */
export function orgZoneNote(deviceZone: string, orgZone: string, at: Date = new Date()): string | null {
  const org = zoneAbbreviation(orgZone, at);
  if (deviceZone === orgZone || zoneAbbreviation(deviceZone, at) === org) return null;
  return `Dates and "today" follow ${tzLabel(orgZone)} (${org}), not this device's time zone.`;
}
