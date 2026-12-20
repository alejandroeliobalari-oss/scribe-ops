/**
 * My schedule (docs/adr/0051): each clinic day in the next 14 days for the login's Providers, who
 * is scribing or that we're finding a scribe, and the regular scribes' upcoming time off (pending
 * or approved, never a reason). A day-by-day list that reads the same on a phone and a desktop.
 */
import { CalendarDays, CalendarOff, MonitorSmartphone } from "lucide-react";
import { PROVIDER_SHIFT_STATE_LABELS, type ProviderSchedule, type ProviderShiftState, type ProviderShiftView } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat, statStrip } from "@/components/ui/stat";
import { cn } from "@/lib/utils";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { formatDate, formatDateRange, formatTimeRange } from "@/lib/format";
import { useMySchedule } from "./api";

const BADGE: Record<ProviderShiftState, Status> = { covered: "assigned", finding: "open", cancelled: "cancelled" };

export function ScheduleView() {
  const q = useMySchedule();
  if (q.isPending) return <Skeleton className="h-72" />;
  if (q.isError) return <QueryError className="rounded-card border" message="Couldn't load your schedule." onRetry={() => q.refetch()} />;
  const s = q.data;
  const many = s.providers.length > 1;
  const days = [...new Set(s.shifts.map((x) => x.date))].sort();
  const count = (st: ProviderShiftState) => s.shifts.filter((x) => x.state === st).length;
  return (
    <div className="space-y-6" data-testid="provider-schedule">
      <div>
        <h1 className="sr-only">My schedule</h1>
        <p className="text-muted-foreground text-sm">{formatDateRange(s.from, s.to)}. Who is scribing each clinic day, and when your scribe is out.</p>
      </div>
      <div className={cn(statStrip, "grid-cols-3")}>
        <Stat label="Covered" value={count("covered")} hint="clinic days" />
        <Stat label="Finding a scribe" value={count("finding")} hint="clinic days" />
        <Stat label="Cancelled" value={count("cancelled")} hint="clinic days" />
      </div>
      <TimeOff s={s} />
      {days.length === 0 ? (
        <EmptyState icon={CalendarDays} title="No clinic days in the next two weeks">
          When scribe shifts are scheduled for you, they show here.
        </EmptyState>
      ) : (
        <ol className="space-y-4" aria-label="Clinic days">
          {days.map((d) => (
            <li key={d}>
              <h2 className="text-muted-foreground mb-2 text-sm font-semibold">{formatDate(d)}</h2>
              <ul className="space-y-2">
                {s.shifts
                  .filter((x) => x.date === d)
                  .map((x) => (
                    <ShiftRow key={x.id} x={x} providerName={many ? s.providers.find((p) => p.id === x.providerId)?.name : undefined} />
                  ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function ShiftRow({ x, providerName }: { x: ProviderShiftView; providerName?: string }) {
  return (
    <li>
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-stack pt-4 text-sm">
          <div className="min-w-0 space-y-0.5">
            <p className="font-medium">
              {formatTimeRange(x.startsAt, x.endsAt, x.timezone)}
              {providerName && <span className="text-muted-foreground font-normal"> · {providerName}</span>}
            </p>
            <p className="text-muted-foreground flex items-center gap-1">
              {x.remote && <MonitorSmartphone className="size-3.5" aria-hidden />}
              {x.remote ? "Remote · " : ""}
              {x.siteName}
            </p>
          </div>
          <div className="flex flex-col items-end gap-1 text-right">
            <StatusBadge status={BADGE[x.state]}>{x.state === "covered" && x.scribe ? x.scribe.name : PROVIDER_SHIFT_STATE_LABELS[x.state]}</StatusBadge>
            {x.offScribeName && <span className="text-muted-foreground text-xs">{x.offScribeName} is off{x.state === "covered" ? ", covered" : ""}</span>}
          </div>
        </CardContent>
      </Card>
    </li>
  );
}

function TimeOff({ s }: { s: ProviderSchedule }) {
  if (!s.timeOff.length) return null;
  const many = s.providers.length > 1;
  const name = (id: string) => s.providers.find((p) => p.id === id)?.name;
  return (
    <section aria-labelledby="time-off-title" className="rounded-card border p-4">
      <h2 id="time-off-title" className="flex items-center gap-inner text-sm font-semibold">
        <CalendarOff className="size-4" aria-hidden /> Upcoming scribe time off
      </h2>
      <ul className="mt-2 space-y-2 text-sm">
        {s.timeOff.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-inner">
            <span>
              <span className="font-medium">{t.scribeName}</span> · {t.startDate === t.endDate ? formatDate(t.startDate) : formatDateRange(t.startDate, t.endDate)}
              {t.startTime && t.endTime ? `, ${t.startTime} to ${t.endTime}` : ""}
              {many && t.providerIds.length ? <span className="text-muted-foreground"> · {t.providerIds.map(name).filter(Boolean).join(", ")}</span> : null}
            </span>
            <StatusBadge status={t.state === "approved" ? "done" : "requested"}>{t.state === "approved" ? "Approved" : "Requested"}</StatusBadge>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground mt-2 text-xs">We find another scribe for those days. Each day above shows who is covering.</p>
    </section>
  );
}
