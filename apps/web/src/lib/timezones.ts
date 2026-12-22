/** US time zones offered in pickers, with plain names (shared with the API, docs/adr/0068). Any other stored zone still shows, spelled out. */
import { US_TIMEZONES, tzLabel } from "@scribe-ops/shared";

export { US_TIMEZONES, tzLabel };

/** The zones to list in a picker: the current one first if it isn't a standard US zone. */
export const tzOptions = (current: string) => [...new Set([current, ...Object.keys(US_TIMEZONES)])].filter(Boolean);
