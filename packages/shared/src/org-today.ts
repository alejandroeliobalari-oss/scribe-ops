/**
 * One "today" across Roster (UI round 3, TDY3). Today, the Calendar and the scribe portal all
 * read the date in the organization's time zone, so two pages never disagree about what day it
 * is when a manager's device is set to another zone or it's late at night.
 */
import { localDate } from "./open-shifts";
import { dateFormat } from "./intl";

/** The organization's time zone, until organizations carry their own. */
export const ORG_TIMEZONE = "America/New_York";

/** YYYY-MM-DD in the organization's time zone. */
export function orgToday(now: Date = new Date()): string {
  return localDate(now, ORG_TIMEZONE);
}

/** Hour of the day (0 to 23) in the organization's time zone. */
export function orgHour(now: Date = new Date()): number {
  const h = dateFormat("en-US", { timeZone: ORG_TIMEZONE, hour: "numeric", hourCycle: "h23" }).format(now);
  return Number(h) % 24;
}

/** Short name of a time zone at a moment, e.g. "EST" or "PST". */
export function zoneAbbreviation(timeZone: string, at: Date = new Date()): string {
  const part = dateFormat("en-US", { timeZone, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName");
  return part?.value ?? timeZone;
}

/**
 * When the device's zone differs from the organization's: a note for the page, e.g.
 * "Dates and 'today' follow Eastern time (EST)." Null when they're the same.
 */
export function orgZoneNote(deviceZone: string, at: Date = new Date()): string | null {
  const org = zoneAbbreviation(ORG_TIMEZONE, at);
  if (deviceZone === ORG_TIMEZONE || zoneAbbreviation(deviceZone, at) === org) return null;
  return `Dates and "today" follow Eastern time (${org}), not this device's time zone.`;
}
