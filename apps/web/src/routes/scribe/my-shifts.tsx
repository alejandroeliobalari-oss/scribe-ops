/** My Shifts: the signed-in Scribe's upcoming Shifts. Owned by workstream: Shift calendar and weekly patterns. */
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck } from "lucide-react";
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
        description={me.scribeId ? `${Math.round(thisWeekHours)} hours in the next 7 days.` : undefined}
      />
      {!me.scribeId ? (
        <p className="text-muted-foreground text-sm">Your account isn't linked to a scribe profile yet. Ask your admin to add you.</p>
      ) : shifts.isPending ? (
        <Skeleton className="h-32" />
      ) : shifts.isError ? (
        <p className="text-destructive text-sm">Couldn't load your shifts. Check your connection and try again.</p>
      ) : upcoming.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground flex items-center gap-2 text-sm">
            <CalendarCheck className="size-4" /> No upcoming shifts. Check Open Shifts to pick some up.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {[...groups.entries()].map(([day, list]) => (
            <section key={day}>
              <h2 className="text-muted-foreground mb-1.5 text-xs font-medium uppercase">
                {day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : formatDay(day, { weekday: "long", month: "short", day: "numeric" })}
              </h2>
              <Card className="py-0">
                <CardContent className="divide-y px-0">
                  {list.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className={s.status === "cancelled" ? "font-medium line-through" : "font-medium"}>{formatRange(s)}</div>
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
