/** Scribe portal: my upcoming shifts, with Post for pickup and a link to ask for time off. */
import { Link } from "react-router";
import { CalendarCheck, Megaphone } from "lucide-react";
import { addDays, type PortalShift } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { PostNote, ShiftPerks } from "@/features/shifts/perks";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDay, formatRange, hours, shiftDate, todayLocal } from "@/features/calendar/lib";
import { useMe } from "@/lib/auth";
import { portalError, useMySchedule, usePortalActions } from "./api";
import { PortalCoverageCards, ShiftCoverageActions } from "@/features/open-shifts/portal-coverage";

export function SchedulePage() {
  const me = useMe();
  const shifts = useMySchedule();
  const list = shifts.data ?? [];
  const today = todayLocal();
  const weekEnd = addDays(today, 6);
  const weekHours = Math.round(list.filter((s) => s.status === "assigned" && shiftDate(s) <= weekEnd).reduce((h, s) => h + hours(s), 0));
  const groups = new Map<string, PortalShift[]>();
  for (const s of list) groups.set(shiftDate(s), [...(groups.get(shiftDate(s)) ?? []), s]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="My schedule"
        description={me.scribeId && shifts.data ? (weekHours > 0 ? `${weekHours} ${weekHours === 1 ? "hour" : "hours"} in the next 7 days.` : "Nothing in the next 7 days.") : undefined}
      />
      <PortalCoverageCards />
      {!me.scribeId ? (
        <Card>
          <EmptyState icon={CalendarCheck} title="Your account isn't linked to a scribe profile yet">
            Ask your admin to add you to the scribe list with this email: {me.email}
          </EmptyState>
        </Card>
      ) : shifts.isPending ? (
        <Skeleton className="h-32" />
      ) : shifts.isError ? (
        <Card className="py-0">
          <QueryError message="Couldn't load your shifts." onRetry={() => shifts.refetch()} />
        </Card>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState
            icon={CalendarCheck}
            title="No upcoming shifts"
            action={
              <Button asChild variant="outline">
                <Link to="/open-shifts">
                  <Megaphone /> Pick up shifts
                </Link>
              </Button>
            }
          >
            Shifts you pick up show here.
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-4">
          {[...groups.entries()].map(([day, items]) => (
            <section key={day}>
              <h2 className="mb-1.5 text-sm font-semibold">
                {day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : formatDay(day, { weekday: "long", month: "short", day: "numeric" })}
              </h2>
              <Card className="py-0">
                <CardContent className="divide-y px-0">
                  {items.map((s) => (
                    <ShiftRow key={s.id} shift={s} />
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

function ShiftRow({ shift: s }: { shift: PortalShift }) {
  const actions = usePortalActions();
  const toast = useToast();
  const cancelled = s.status === "cancelled";
  const error = portalError(actions.post.error ?? actions.unpost.error);

  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className={cancelled ? "text-muted-foreground font-medium tabular-nums line-through" : "font-medium tabular-nums"}>{formatRange(s)}</div>
          <div className="truncate text-sm">{s.providerName}</div>
          <div className="text-muted-foreground truncate text-xs">{s.siteName}</div>
          <PostNote note={s.postNote} />
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {cancelled && <Badge variant="secondary">Cancelled</Badge>}
          {s.timeOff ? (
            <Badge variant="warning">Time off: needs coverage</Badge>
          ) : (
            s.postedAt && <Badge variant="info">Posted for pickup</Badge>
          )}
          <ShiftPerks s={s} personalFrom="you" />
        </div>
      </div>

      {!cancelled && (
        <div className="flex flex-wrap gap-2">
          {s.timeOff ? (
            <Button size="sm" variant="outline" asChild>
              <Link to="/time-off">See time off request</Link>
            </Button>
          ) : s.postedAt ? (
            <Button
              size="sm"
              variant="ghost"
              loading={actions.unpost.isPending}
              onClick={() => actions.unpost.mutate(s.id, { onSuccess: () => toast("Taken back. You're still on this shift.") })}
            >
              Take it back
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="outline"
                loading={actions.post.isPending}
                onClick={() => actions.post.mutate(s.id, { onSuccess: () => toast("Posted. You keep the shift until someone else is approved for it.") })}
              >
                Post for pickup
              </Button>
              <Button size="sm" variant="ghost" asChild>
                <Link to={`/time-off?start=${shiftDate(s)}`}>Ask for time off</Link>
              </Button>
              <ShiftCoverageActions shift={s} />
            </>
          )}
        </div>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
