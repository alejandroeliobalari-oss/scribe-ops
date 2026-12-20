/**
 * Time zone names and checks (multi-company M2, docs/adr/0068). No imports, so any module
 * (domain.ts included) can use them without an import cycle.
 */

/**
 * The zone a new company starts with, and the one existing rows were backfilled with. Only for
 * defaults: code that knows the company uses the company's zone.
 */
export const DEFAULT_TIMEZONE = "America/New_York";

/** US time zones offered first in pickers, with plain names. */
export const US_TIMEZONES: Record<string, string> = {
  "America/New_York": "Eastern",
  "America/Chicago": "Central",
  "America/Denver": "Mountain",
  "America/Phoenix": "Arizona",
  "America/Los_Angeles": "Pacific",
  "America/Anchorage": "Alaska",
  "Pacific/Honolulu": "Hawaii",
};

/** True for an IANA zone this runtime knows, e.g. "America/Chicago". */
export function isTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64 || !/^[A-Za-z][A-Za-z0-9_+\-/]*$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "Pacific time", or the zone spelled out ("Europe/London" → "Europe/London"). */
export const tzLabel = (tz: string) => (US_TIMEZONES[tz] ? `${US_TIMEZONES[tz]} time` : tz.replace(/_/g, " "));

/** Short plain name for a label: "Pacific", or the zone's city ("London"). */
export const tzShort = (tz: string) => US_TIMEZONES[tz] ?? (tz.split("/").pop() ?? tz).replace(/_/g, " ");
