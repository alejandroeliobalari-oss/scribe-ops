/**
 * Tomorrow on Today, from 3 pm in the organization's time zone (TDY9): the first shifts, what's
 * still open and who is off, so the afternoon check of tomorrow is one glance.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowRight, Sunrise } from "lucide-react";
import { addDays } from "@scribe-ops/shared";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CountBadge } from "@/components/ui/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { overlayFor, useTimeOffOverlay } from "@/features/availability/calendar-overlay";
import { formatRange, useShifts } from "@/features/calendar/lib";
import { orgHour } from "@/lib/org-zone";

/** True from 3 pm (organization time) until midnight; checked every minute. */
export function useAfternoon(): boolean {
  const [on, setOn] = useState(() => orgHour() >= 15);
  useEffect(() => {
    const t = setInterval(() => setOn(orgHour() >= 15), 60_000);
    return () => clearInterval(t);
  }, []);
  return on;
}

export function TomorrowCard({ today }: { today: string }) {
  const day = addDays(today, 1);
  const shifts = useShifts(day, day, {});
  const off = useTimeOffOverlay(day, day);
  const list = (shifts.data ?? []).filter((s) => s.status !== "cancelled").sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const open = list.filter((s) => s.status === "open");
  const first = list.slice(0, 4);
  const away = overlayFor(day, off.data).timeOff;
  return (
    <Card role="region" aria-labelledby="today-tomorrow">
      <CardHeader className="pb-0">
        <CardTitle className="flex items-center gap-stack text-sm">
          <Sunrise className="text-muted-foreground size-4" aria-hidden />
          <h2 id="today-tomorrow" className="font-semibold">
            <Link to={`/?view=day&date=${day}`} className="group inline-flex items-center gap-inner hover:underline">
              Tomorrow
              <ArrowRight className="text-muted-foreground size-3.5" aria-hidden />
            </Link>
          </h2>
          {open.length > 0 && <CountBadge count={open.length} tone="attention" label={`${open.length} open`} className="ml-auto" />}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-group text-sm sm:grid-cols-3">
        {shifts.isPending ? (
          <>
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
            <Skeleton className="h-16" />
          </>
        ) : (
          <>
            <div>
              <h3 className="text-muted-foreground mb-1 text-xs font-medium">First shifts</h3>
              {first.length ? (
                <ul className="space-y-1" aria-label="First shifts tomorrow">
                  {first.map((s) => (
                    <li key={s.id} className="tabular-nums">
                      {formatRange(s)} · {s.providerName}
                      <span className="text-muted-foreground"> · {s.scribeName ?? "Open"}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No shifts tomorrow.</p>
              )}
            </div>
            <div>
              <h3 className="text-muted-foreground mb-1 text-xs font-medium">Still open</h3>
              {open.length ? (
                <ul className="space-y-1" aria-label="Open shifts tomorrow">
                  {open.slice(0, 4).map((s) => (
                    <li key={s.id}>
                      <Link to={`/?view=day&date=${day}&shift=${s.id}`} className="tabular-nums hover:underline">
                        {formatRange(s)} · {s.providerName}
                      </Link>
                    </li>
                  ))}
                  {open.length > 4 && <li className="text-muted-foreground">And {open.length - 4} more</li>}
                </ul>
              ) : (
                <p>Every shift has a scribe.</p>
              )}
            </div>
            <div>
              <h3 className="text-muted-foreground mb-1 text-xs font-medium">Off tomorrow</h3>
              {away.length ? (
                <ul className="space-y-1" aria-label="Scribes off tomorrow">
                  {away.map((t) => (
                    <li key={t.id}>{t.scribeName}</li>
                  ))}
                </ul>
              ) : (
                <p>Nobody has time off.</p>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
