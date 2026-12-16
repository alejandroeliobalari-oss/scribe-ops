/** US time zones offered in pickers, with plain names. Any other stored zone still shows, spelled out. */
export const US_TIMEZONES: Record<string, string> = {
  "America/New_York": "Eastern",
  "America/Chicago": "Central",
  "America/Denver": "Mountain",
  "America/Phoenix": "Arizona",
  "America/Los_Angeles": "Pacific",
  "America/Anchorage": "Alaska",
  "Pacific/Honolulu": "Hawaii",
};

export const tzLabel = (tz: string) => (US_TIMEZONES[tz] ? `${US_TIMEZONES[tz]} time` : tz.replace(/_/g, " "));

/** The zones to list in a picker: the current one first if it isn't a standard US zone. */
export const tzOptions = (current: string) => [...new Set([current, ...Object.keys(US_TIMEZONES)])].filter(Boolean);
