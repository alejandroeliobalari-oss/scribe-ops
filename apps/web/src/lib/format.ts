/**
 * LOO8 and LOO9: one way to write each kind of date and time across Roster. Pages call these
 * instead of building their own Intl formats. English (US) only.
 *
 * Dates
 * - day:      "Thu, Dec 17"         lists, chips, headings within the current year
 * - dayYear:  "Thu, Dec 17, 2026"   anything outside the current year, records, exports
 * - range:    "Dec 14 to 20, 2026"  week and date ranges
 * - relative: "2 min ago", "Yesterday", then the day format: activity and messages only
 * Times (issue #56: Ale chose full times everywhere, even on chips; Settings > Schedule, "Time
 * format", can switch chips back to the short form, docs/adr/0052)
 * - time:      "8:00 AM";  timeRange: "8:00 AM to 5:00 PM"   everywhere by default
 * - compact:   "8 AM–5 PM", "8:30 AM–5 PM"                    chips and phone cards, only when the
 *                                                              time style is "short_chips"
 * Times take an ISO instant and a time zone (the Site's); dates take YYYY-MM-DD.
 */
import { dateFormat } from "@scribe-ops/shared";
const LOCALE = "en-US";

export type TimeStyle = "full" | "short_chips";
let timeStyle: TimeStyle = "full";
/** Set from Settings > Schedule, "Time format" (useTimeStyleSync in the app shell). */
export function setTimeStyle(s: TimeStyle) {
  timeStyle = s;
}
export const getTimeStyle = () => timeStyle;

function ymdToUtc(ymd: string) {
  return new Date(`${ymd}T00:00:00Z`);
}

export function formatDate(ymd: string, style: "day" | "dayYear" = "day", now = new Date()): string {
  const d = ymdToUtc(ymd);
  if (Number.isNaN(d.getTime())) return "";
  const withYear = style === "dayYear" || d.getUTCFullYear() !== now.getFullYear();
  return dateFormat(LOCALE, { weekday: "short", month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(d);
}

/** "Dec 14 to 20, 2026", "Dec 28, 2026 to Jan 3, 2027", "Dec 14 to Jan 3, 2027" (same year). */
export function formatDateRange(fromYmd: string, toYmd: string): string {
  const a = ymdToUtc(fromYmd);
  const b = ymdToUtc(toYmd);
  const md = (d: Date) => dateFormat(LOCALE, { month: "short", day: "numeric", timeZone: "UTC" }).format(d);
  const y = (d: Date) => d.getUTCFullYear();
  if (fromYmd === toYmd) return `${md(a)}, ${y(a)}`;
  if (y(a) !== y(b)) return `${md(a)}, ${y(a)} to ${md(b)}, ${y(b)}`;
  if (a.getUTCMonth() === b.getUTCMonth()) return `${md(a)} to ${b.getUTCDate()}, ${y(b)}`;
  return `${md(a)} to ${md(b)}, ${y(b)}`;
}

export function formatTime(iso: string, timeZone: string, { compact: wantCompact = false } = {}): string {
  const compact = wantCompact && timeStyle === "short_chips";
  const d = new Date(iso);
  const parts = dateFormat(LOCALE, { hour: "numeric", minute: "2-digit", timeZone }).formatToParts(d);
  const hour = parts.find((p) => p.type === "hour")?.value ?? "";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  const period = parts.find((p) => p.type === "dayPeriod")?.value ?? "";
  if (compact && minute === "00") return `${hour}\u00a0${period}`;
  return `${hour}:${minute}\u00a0${period}`;
}

export function formatTimeRange(startIso: string, endIso: string, timeZone: string, { compact: wantCompact = false } = {}): string {
  const compact = wantCompact && timeStyle === "short_chips";
  const a = formatTime(startIso, timeZone, { compact });
  const b = formatTime(endIso, timeZone, { compact });
  return compact ? `${a}–${b}` : `${a} to ${b}`;
}

/** "Just now", "5 min ago", "3 h ago", "Yesterday", then "Thu, Dec 17". */
export function formatRelative(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const s = Math.round((now.getTime() - d.getTime()) / 1000);
  if (s < 0) return formatDate(localYmd(d));
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)}\u00a0min ago`;
  if (s < 6 * 3600) return `${Math.floor(s / 3600)}\u00a0h ago`;
  const today = localYmd(now);
  const that = localYmd(d);
  if (that === today) return `Today, ${formatTime(iso, Intl.DateTimeFormat().resolvedOptions().timeZone)}`;
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (that === localYmd(y)) return "Yesterday";
  return formatDate(that, "day", now);
}

function localYmd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** TYP11: "27 h", "30 min" with a non-breaking space so the unit never wraps alone. */
export function withUnit(n: number | string, unit: string) {
  return `${n}\u00a0${unit}`;
}
