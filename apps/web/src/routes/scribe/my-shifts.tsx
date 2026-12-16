/** My Shifts: the signed-in Scribe's upcoming Shifts. Owned by workstream: Shift calendar and weekly patterns. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { CalendarCheck, Megaphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, QueryError } from "@/components/empty-state";
import type { ShiftView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { get } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { liveKey } from "@/lib/live";
import { formatDay, formatRange, hours, shiftDate, todayLocal } from "@/features/calendar/lib";
import { addDays } from "@scribe-ops/shared";

export function MyShiftsPage() {
  const me = useMe();
  const shifts = useQuery({ queryKey: liveKey("shift", "mine"), queryFn: () => get<ShiftView[]>("/api/shifts/mine") });
  const now = Date.now();
  const upcoming = (shifts.data ?? []).filter((s) => Date.parse(s.endsAt) > now);
  const today = todayLocal();
  const weekEnd = addDays(today, 6);
  const thisWeekHours = upcoming
    .filter((s) => s.status !== "cancelled" && shiftDate(s) <= weekEnd)
    .reduce((h, s) => h + hours(s), 0);

  const groups = new Map<string, ShiftView[]>();
  for (const s of upcoming) groups.set(shiftDate(s), [...(groups.get(shiftDate(s)) ?? []), s]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="My Shifts"
        description={
          me.scribeId && shifts.data
            ? thisWeekHours > 0
              ? `${Math.round(thisWeekHours)} ${Math.round(thisWeekHours) === 1 ? "hour" : "hours"} in the next 7 days.`
              : "Nothing in the next 7 days."
            : undefined
        }
      />
      {!me.scribeId ? (
        <Card>
          <EmptyState icon={CalendarCheck} title="Your account isn't linked to a scribe profile yet">
            Ask your admin to add you to the scribe list with this email: {me.email}
          </EmptyState>
        </Card>
      ) : shifts.isPending ? (
        <Skeleton className="h-32" />
      ) : shifts.isError ? (
        <Card className="py-0"><QueryError message="Couldn't load your shifts." onRetry={() => shifts.refetch()} /></Card>
      ) : upcoming.length === 0 ? (
        <Card>
          <EmptyState
            icon={CalendarCheck}
            title="No upcoming shifts"
            action={
              <Button asChild variant="outline">
                <Link to="/open-shifts">
                  <Megaphone /> See Open Shifts
                </Link>
              </Button>
            }
          >
            Pick up an Open Shift at one of your sites and it appears here.
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-3">
          {[...groups.entries()].map(([day, list]) => (
            <section key={day}>
              <h2 className="mb-1.5 text-sm font-semibold">
                {day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : formatDay(day, { weekday: "long", month: "short", day: "numeric" })}
              </h2>
              <Card className="py-0">
                <CardContent className="divide-y px-0">
                  {list.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className={s.status === "cancelled" ? "text-muted-foreground font-medium tabular-nums line-through" : "font-medium tabular-nums"}>{formatRange(s)}</div>
                        <div className="truncate text-sm">{s.providerName}</div>
                        <div className="text-muted-foreground truncate text-xs">{s.siteName}</div>
                      </div>
                      {s.status === "cancelled" && <Badge variant="secondary">Cancelled</Badge>}
                    </div>
                  ))}
                </CardContent>
              </Card>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
