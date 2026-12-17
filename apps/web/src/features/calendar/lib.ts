/** Calendar helpers. Owned by workstream: Shift calendar and weekly patterns. */
import { patientInfoMessage } from "@/lib/patient-info";
import { useQuery } from "@tanstack/react-query";
import { addDays, localDate, localTime, zonedTimeToUtc, type CalendarLookups, type ShiftView } from "@scribe-ops/shared";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const todayLocal = () => localDate(new Date(), browserTimeZone());

/** Sites, providers and scribes for filters and forms. Refetched on site changes and every minute. */
export function useLookups() {
  return useQuery({
    queryKey: liveKey("site", "calendar-lookups"),
    queryFn: () => get<CalendarLookups>("/api/shifts/lookups"),
    staleTime: 60_000,
  });
}

/** Shifts whose Site-local start date is in [from, to] (inclusive dates). */
export function useShifts(from: string, to: string, filters: { siteId?: string; providerId?: string; scribeId?: string }) {
  const tz = browserTimeZone();
  // Pad by a day each side so Sites in other timezones are covered, then filter by Site-local date.
  const params = new URLSearchParams({
    from: zonedTimeToUtc(addDays(from, -1), "00:00", tz),
    to: zonedTimeToUtc(addDays(to, 2), "00:00", tz),
  });
  for (const [k, v] of Object.entries(filters)) if (v) params.set(k, v);
  return useQuery({
    queryKey: liveKey("shift", "calendar", from, to, filters),
    queryFn: () => get<ShiftView[]>(`/api/shifts?${params}`),
    select: (rows) => rows.filter((s) => {
      const d = shiftDate(s);
      return d >= from && d <= to;
    }),
    placeholderData: (prev) => prev,
  });
}

export const shiftDate = (s: Pick<ShiftView, "startsAt" | "siteTimezone">) => localDate(s.startsAt, s.siteTimezone);

/** "8:00 AM" style time, in the Site's timezone. */
export function formatTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(iso));
}

export function formatRange(s: Pick<ShiftView, "startsAt" | "endsAt" | "siteTimezone">): string {
  return `${formatTime(s.startsAt, s.siteTimezone)} – ${formatTime(s.endsAt, s.siteTimezone)}`;
}

export function hours(s: Pick<ShiftView, "startsAt" | "endsAt">): number {
  return (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 3_600_000;
}

/** "Mon, Jan 4" for a YYYY-MM-DD date. */
export function formatDay(date: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) {
  return new Intl.DateTimeFormat(undefined, { ...opts, timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

/** Site-local date and HH:MM times for a Shift's edit form. */
export function toLocalFields(s: Pick<ShiftView, "startsAt" | "endsAt">, tz: string) {
  return { date: localDate(s.startsAt, tz), start: localTime(s.startsAt, tz), end: localTime(s.endsAt, tz) };
}

/** UTC instants from Site-local form fields; an end at or before the start runs into the next day. */
export function fromLocalFields(f: { date: string; start: string; end: string }, tz: string) {
  return {
    startsAt: zonedTimeToUtc(f.date, f.start, tz),
    endsAt: zonedTimeToUtc(f.end <= f.start ? addDays(f.date, 1) : f.date, f.end, tz),
  };
}

export function errorMessage(e: unknown): string {
  const phi = patientInfoMessage(e);
  if (phi) return phi;
  const body = (e as { body?: { message?: string; error?: string } } | null)?.body;
  return body?.message ?? (body?.error === "invalid_input" ? "Some fields are not valid." : "Something went wrong. Try again.");
}
