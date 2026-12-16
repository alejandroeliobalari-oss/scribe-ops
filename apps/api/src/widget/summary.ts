/**
 * Owned by workstream: Android and Mac wrappers + widget.
 * Pure builder for the Android widget summary, so it can be tested without D1.
 */
import { WIDGET_SHIFT_LIMIT, type Role, type WidgetShift, type WidgetSummary } from "@scribe-ops/shared";

export interface SummaryShift {
  id: string;
  siteId: string;
  providerId: string;
  scribeId: string | null;
  startsAt: string;
  endsAt: string;
  status: "assigned" | "open" | "cancelled";
  fillMode: "request" | "first_claim";
}

export interface SummaryInput {
  role: Role;
  now: Date;
  /** Shifts from roughly yesterday onwards; cancelled ones are ignored. */
  shifts: SummaryShift[];
  sites: Map<string, { name: string; timezone: string }>;
  providers: Map<string, string>;
  /** Pending Shift Requests per Shift id. */
  pendingRequests: Map<string, number>;
  pendingDropRequests: number;
  /** Scribe only. */
  scribeId?: string | null;
  trainedSiteIds?: Set<string>;
}

/** YYYY-MM-DD of an instant in a timezone. */
export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

function time(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(at);
}

/** "Today · 1:00 PM – 10:00 PM", "Tomorrow · ...", or "Thu, Dec 18 · ...", in the Site's timezone. */
export function shiftLabel(startsAt: string, endsAt: string, timeZone: string, now: Date): string {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const day = localDate(start, timeZone);
  const today = localDate(now, timeZone);
  const tomorrow = localDate(new Date(now.getTime() + 86_400_000), timeZone);
  const dayText =
    day === today
      ? "Today"
      : day === tomorrow
        ? "Tomorrow"
        : new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" }).format(start);
  return `${dayText} · ${time(start, timeZone)} – ${time(end, timeZone)}`;
}

export function buildWidgetSummary(input: SummaryInput): WidgetSummary {
  const { now, sites, providers } = input;
  // Skip cancelled Shifts and any with an unreadable time rather than failing the whole widget.
  const readable = (s: SummaryShift) => !Number.isNaN(Date.parse(s.startsAt)) && !Number.isNaN(Date.parse(s.endsAt));
  const live = input.shifts.filter((s) => s.status !== "cancelled" && readable(s));
  const tzOf = (s: SummaryShift) => sites.get(s.siteId)?.timezone ?? "UTC";
  const isToday = (s: SummaryShift) => localDate(new Date(s.startsAt), tzOf(s)) === localDate(now, tzOf(s));
  const upcoming = (s: SummaryShift) => new Date(s.endsAt).getTime() > now.getTime();
  const byStart = (a: SummaryShift, b: SummaryShift) => Date.parse(a.startsAt) - Date.parse(b.startsAt);

  const row = (s: SummaryShift, pending: number): WidgetShift => ({
    id: s.id,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    siteName: sites.get(s.siteId)?.name ?? "Unknown site",
    providerName: providers.get(s.providerId) ?? "Unknown provider",
    label: shiftLabel(s.startsAt, s.endsAt, tzOf(s), now),
    fillMode: s.fillMode,
    pendingRequests: pending,
  });

  const openUpcoming = live.filter((s) => s.status === "open" && upcoming(s)).sort(byStart);

  if (input.role === "admin") {
    const todays = live.filter(isToday);
    const withRequests = openUpcoming.filter((s) => (input.pendingRequests.get(s.id) ?? 0) > 0);
    return {
      role: "admin",
      generatedAt: now.toISOString(),
      today: {
        total: todays.length,
        covered: todays.filter((s) => s.status === "assigned").length,
        open: todays.filter((s) => s.status === "open").length,
      },
      shifts: withRequests.slice(0, WIDGET_SHIFT_LIMIT).map((s) => row(s, input.pendingRequests.get(s.id) ?? 0)),
      moreShifts: Math.max(0, withRequests.length - WIDGET_SHIFT_LIMIT),
      openShiftsTotal: openUpcoming.length,
      pendingDropRequests: input.pendingDropRequests,
      nextShift: null,
    };
  }

  const trained = input.trainedSiteIds ?? new Set<string>();
  const available = openUpcoming.filter((s) => trained.has(s.siteId));
  const mine = live
    .filter((s) => s.status === "assigned" && s.scribeId != null && s.scribeId === input.scribeId && upcoming(s))
    .sort(byStart);
  return {
    role: "scribe",
    generatedAt: now.toISOString(),
    today: null,
    shifts: available.slice(0, WIDGET_SHIFT_LIMIT).map((s) => row(s, 0)),
    moreShifts: Math.max(0, available.length - WIDGET_SHIFT_LIMIT),
    openShiftsTotal: available.length,
    pendingDropRequests: 0,
    nextShift: mine[0] ? row(mine[0], 0) : null,
  };
}
