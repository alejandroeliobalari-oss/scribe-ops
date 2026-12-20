/**
 * The company's time zone in the web app (multi-company M2, docs/adr/0068). It comes with
 * /api/me; MeProvider sets it before any page renders, so helpers that run outside React (date
 * defaults, localStorage keys) can read it. Pages that show the zone use useOrgZone() so they
 * re-render if it changes.
 */
import {
  DEFAULT_TIMEZONE,
  orgHour as hourIn,
  orgToday as todayIn,
  orgZoneNote as zoneNote,
  tzShort,
} from "@scribe-ops/shared";

let current = DEFAULT_TIMEZONE;

/** Called by MeProvider with /api/me's orgTimezone. */
export function setOrgZone(tz: string | undefined | null): void {
  if (tz) current = tz;
}

/** The company's IANA zone, e.g. "America/Chicago". */
export const orgZone = () => current;

/** YYYY-MM-DD in the company's zone. */
export const orgToday = (now: Date = new Date()) => todayIn(current, now);

/** Hour of the day (0 to 23) in the company's zone. */
export const orgHour = (now: Date = new Date()) => hourIn(current, now);

/** A note for pages when this device's zone differs from the company's, else null. */
export const orgZoneNote = (deviceZone: string, at: Date = new Date()) => zoneNote(deviceZone, current, at);

/** "Pacific", for labels such as "Send at (Pacific)". */
export const orgZoneShort = () => tzShort(current);
