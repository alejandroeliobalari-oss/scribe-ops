/** Owned by workstream: AI assistant. Small date and label helpers. */

import { ORG_TIMEZONE } from "@scribe-ops/shared";

/** Org-level default zone for "today" until orgs carry their own timezone (one rule app-wide, TDY3). */
export { ORG_TIMEZONE };

/** YYYY-MM-DD for `at` in `timeZone`. */
export function dateIn(at: Date, timeZone = ORG_TIMEZONE): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

/** "Tue Jan 5, 13:00-22:00 · Central Hospital ED · Dr. Jordan Patel" */
export function shiftLabel(s: { startsAt: string; endsAt: string; siteName: string; providerName: string; timezone?: string | null }): string {
  const tz = s.timezone || ORG_TIMEZONE;
  if (Number.isNaN(Date.parse(s.startsAt)) || Number.isNaN(Date.parse(s.endsAt))) return `${s.startsAt} · ${s.siteName} · ${s.providerName}`;
  const day = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric" }).format(new Date(s.startsAt));
  const t = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
  return `${day}, ${t(s.startsAt)}-${t(s.endsAt)} · ${s.siteName} · ${s.providerName}`;
}

/** Fills {{a.b}} placeholders; unknown ones are left as-is so the Admin notices. */
export function fillPlaceholders(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, key: string) => values[key] ?? m);
}
