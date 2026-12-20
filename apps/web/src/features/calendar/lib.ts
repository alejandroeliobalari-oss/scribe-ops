/** Calendar helpers. Owned by workstream: Shift calendar and weekly patterns. */
import { patientInfoMessage } from "@/lib/patient-info";
import { useQuery } from "@tanstack/react-query";
import { addDays, CANCEL_REASON_LABELS, describeNotice, localDate, noticeOf, localTime, zonedTimeToUtc, type CalendarLookups, type ShiftView, dateFormat } from "@scribe-ops/shared";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { formatTimeRange, getTimeStyle } from "@/lib/format";
import { orgToday } from "@/lib/org-zone";

export const browserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** Today in the organization's time zone: the same date Today and the portal use (TDY3). */
export const todayLocal = () => orgToday();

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
  return dateFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone }).format(new Date(iso));
}

export function formatRange(s: Pick<ShiftView, "startsAt" | "endsAt" | "siteTimezone">): string {
  return `${formatTime(s.startsAt, s.siteTimezone)} – ${formatTime(s.endsAt, s.siteTimezone)}`;
}

export function hours(s: Pick<ShiftView, "startsAt" | "endsAt">): number {
  return (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 3_600_000;
}

/** "Mon, Jan 4" for a YYYY-MM-DD date. */
export function formatDay(date: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) {
  return dateFormat(undefined, { ...opts, timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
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
  return body?.message ?? (body?.error === "invalid_input" ? "Some fields are not valid." : "That didn't work. Check your connection and try again.");
}

/**
 * The time on a chip, in the Site's zone. Full ("8:00 AM to 5:00 PM", issue #56) unless Settings >
 * Schedule, "Time format", picks short chips: "8–5", "7:30–3:30", "11–7:30" (CAL1).
 */
export function shortRange(s: Pick<ShiftView, "startsAt" | "endsAt" | "siteTimezone">): string {
  if (getTimeStyle() === "full") return formatTimeRange(s.startsAt, s.endsAt, s.siteTimezone);
  const t = (iso: string) => {
    const [h, m] = localTime(iso, s.siteTimezone).split(":").map(Number) as [number, number];
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return m ? `${h12}:${String(m).padStart(2, "0")}` : String(h12);
  };
  return `${t(s.startsAt)}–${t(s.endsAt)}`;
}

/** "Rivera" from "Sam Rivera" and "Lin" from "Dr. Jordan Lin" (CAL1). */
export function lastName(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter((p) => !/^(dr|md|do|np|pa)\.?$/i.test(p) && !/^[A-Z]{2,4}(,)?$/.test(p.replace(/,$/, "")));
  return parts[parts.length - 1]?.replace(/,$/, "") ?? "";
}

/** A short site code for chips (CAL1): "Central Hospital ED" → "CHE", "Northside Clinic" → "NC". */
export function siteCode(name: string): string {
  const words = name.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0]!.slice(0, 3).toUpperCase();
  return words
    .filter((w) => !/^(of|the|and|at|for)$/i.test(w))
    .map((w) => (/^[A-Z0-9]{2,4}$/.test(w) ? w : w[0]!.toUpperCase()))
    .join("")
    .slice(0, 4);
}

/**
 * Site colors (CAL2): each Site gets one of eight dot colors, in name order, so a week can be
 * scanned by location. Automatic for now; choosing a color per Site needs a Sites setting (issue).
 */
export const SITE_DOT = ["bg-[oklch(60%_.15_250)]", "bg-[oklch(62%_.14_150)]", "bg-[oklch(68%_.15_70)]", "bg-[oklch(58%_.17_25)]", "bg-[oklch(58%_.15_300)]", "bg-[oklch(62%_.11_195)]", "bg-[oklch(60%_.15_340)]", "bg-[oklch(55%_.06_100)]"] as const;
export function siteColors(sites: { id: string; name: string }[]): Map<string, string> {
  return new Map([...sites].sort((a, b) => a.name.localeCompare(b.name)).map((s, i) => [s.id, SITE_DOT[i % SITE_DOT.length]!]));
}

/** "9 h", "8.5 h" for a start and end "HH:MM" (overnight runs into the next day). FRM14. */
export function lengthLabel(start: string, end: string): string {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  if (!/^\d\d:\d\d$/.test(start) || !/^\d\d:\d\d$/.test(end)) return "";
  let d = m(end) - m(start);
  if (d <= 0) d += 24 * 60;
  return `${Math.round((d / 60) * 10) / 10} h`;
}

/** The usual start and end times at a Site, most common first (FRM14), from shifts already loaded. */
export function usualTimes(shifts: Pick<ShiftView, "siteId" | "startsAt" | "endsAt" | "siteTimezone" | "status">[], siteId: string, max = 3): { start: string; end: string }[] {
  const count = new Map<string, number>();
  for (const s of shifts) {
    if (s.siteId !== siteId || s.status === "cancelled") continue;
    const k = `${localTime(s.startsAt, s.siteTimezone)}|${localTime(s.endsAt, s.siteTimezone)}`;
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  return [...count]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([k]) => {
      const [start, end] = k.split("|") as [string, string];
      return { start, end };
    });
}

/** "7–3" for "07:00"–"15:00" (FRM14 chips). */
export function shortHm(start: string, end: string): string {
  const t = (hm: string) => {
    const [h, m] = hm.split(":").map(Number) as [number, number];
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return m ? `${h12}:${String(m).padStart(2, "0")}` : String(h12);
  };
  return `${t(start)}–${t(end)}`;
}

/**
 * What a cancelled Shift says about why (Provider cancellations): "Provider cancelled, same day, 2 h notice".
 * Short form for chips: "Prov. cancelled" or "Cancelled".
 */
export function cancelledText(s: Pick<ShiftView, "startsAt" | "siteTimezone" | "cancelReason" | "cancelNoticeAt">, short = false): string {
  if (s.cancelReason !== "provider_cancelled") return short || !s.cancelReason || s.cancelReason === "other" ? "Cancelled" : `Cancelled: ${CANCEL_REASON_LABELS[s.cancelReason]}`;
  if (short) return "Prov. cancelled";
  return s.cancelNoticeAt ? `Provider cancelled clinic (${describeNotice(noticeOf(s.startsAt, s.cancelNoticeAt, s.siteTimezone))})` : "Provider cancelled clinic";
}
