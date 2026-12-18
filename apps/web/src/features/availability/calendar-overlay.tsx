/**
 * Time off on the admin calendar (OFF4, workstream 5). Workstream 3 mounts the strip in its
 * calendar views:
 *
 *   const overlay = useTimeOffOverlay(from, to);           // once per visible range
 *   <TimeOffStrip day="2026-12-18" overlay={overlay.data} /> // in each day column / day view
 *
 * Shows approved and pending Time Off Requests, Recurring Unavailability for that weekday
 * (information only) and Blackout Dates.
 */
import { useQuery } from "@tanstack/react-query";
import { Ban, CalendarX, Clock } from "lucide-react";
import { weekdayOf, type CalendarTimeOff } from "@scribe-ops/shared";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";

/** Time off, weekly unavailability and blackouts for [from, to] (YYYY-MM-DD, inclusive). */
export function useTimeOffOverlay(from: string, to: string) {
  return useQuery({
    queryKey: liveKey("time_off", "calendar-overlay", from, to),
    queryFn: () => get<CalendarTimeOff>(`/api/time-off/calendar?from=${from}&to=${to}`),
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  });
}

/** The overlay entries for one day. */
export function overlayFor(day: string, o: CalendarTimeOff | undefined) {
  if (!o) return { timeOff: [], unavailable: [], blackouts: [] };
  const wd = weekdayOf(day);
  return {
    timeOff: o.timeOff.filter((t) => t.startDate <= day && day <= t.endDate),
    unavailable: o.unavailable.filter((u) => u.weekday === wd),
    blackouts: o.blackouts.filter((b) => b.startDate <= day && day <= b.endDate),
  };
}

const time = (u: { startTime: string | null; endTime: string | null }) =>
  u.startTime && u.endTime ? `${u.startTime}–${u.endTime}` : u.startTime ? `after ${u.startTime}` : u.endTime ? `before ${u.endTime}` : "all day";

/** A compact list of who is off or usually unavailable on `day`. Renders nothing when empty. */
export function TimeOffStrip({ day, overlay, className }: { day: string; overlay: CalendarTimeOff | undefined; className?: string }) {
  const { timeOff, unavailable, blackouts } = overlayFor(day, overlay);
  if (!timeOff.length && !unavailable.length && !blackouts.length) return null;
  return (
    <ul className={cn("space-y-0.5 text-xs leading-tight", className)} aria-label="Time off and availability">
      {blackouts.map((b) => (
        <li key={b.id} className="text-warning-foreground flex items-center gap-inner truncate" title={`Blackout: ${b.label}${b.divisionName ? ` (${b.divisionName})` : ""}`}>
          <Ban className="size-3 shrink-0" aria-hidden /> {b.label}
        </li>
      ))}
      {timeOff.map((t) => (
        <li
          key={t.id}
          className={cn("flex items-center gap-inner truncate", t.status === "approved" ? "text-muted-foreground" : "text-status-requested-foreground")}
          title={`${t.scribeName}: ${t.kind === "call_out" ? "call-out" : "time off"}${t.status === "approved" ? "" : " (finding coverage)"}`}
        >
          <CalendarX className="size-3 shrink-0" aria-hidden /> {t.scribeName}
          {t.kind === "call_out" && <span className="sr-only"> (call-out)</span>}
        </li>
      ))}
      {unavailable.map((u) => (
        <li key={u.id} className="text-muted-foreground/80 flex items-center gap-inner truncate" title={`${u.scribeName} is usually unavailable ${time(u)}${u.note ? `: ${u.note}` : ""}`}>
          <Clock className="size-3 shrink-0" aria-hidden /> {u.scribeName} {time(u)}
        </li>
      ))}
    </ul>
  );
}
