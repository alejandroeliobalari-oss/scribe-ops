/**
 * Attendance page tabs for workstream 4, round two (docs/adr/0028): the pay period close
 * checklist (TIM3) and attendance points (TIM5).
 */
import { useState } from "react";
import { CheckCircle2, ClipboardCheck, Gauge } from "lucide-react";
import { addDaysIso, closeItems, POINT_KIND_LABELS, type CloseChecklistGroup } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDay, formatTime } from "@/features/calendar/lib";
import { errText } from "@/features/people/scribe-panel";
import { post, useAct } from "@/features/attendance/api";
import { useMe } from "@/lib/auth";
import { useCloseChecklist, usePoints } from "./api";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---- Pay period close checklist (TIM3) ------------------------------------------

export function PayPeriodCloseView() {
  const [date, setDate] = useState("");
  const q = useCloseChecklist(date);
  const me = useMe();
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError)
    return (
      <Card className="py-0">
        <QueryError message="Couldn't load the checklist." onRetry={() => q.refetch()} />
      </Card>
    );
  const { period, groups, punches } = q.data;
  const cutoff = new Date(period.cutoffAt);
  const closed = cutoff.getTime() < Date.now();
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-stack">
        <Button size="sm" variant="outline" onClick={() => setDate(addDaysIso(period.start, -1))}>
          Previous period
        </Button>
        <div className="text-sm">
          <span className="font-medium">
            {formatDay(period.start)} to {formatDay(period.end)}
          </span>
          <span className="text-muted-foreground">
            {" "}
            · {closed ? "closed" : "closes"} {cutoff.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
          </span>
        </div>
        <Button size="sm" variant="outline" onClick={() => setDate(addDaysIso(period.end, 1))}>
          Next period
        </Button>
      </div>
      <p className="text-sm">
        Before the cutoff, clear what's waiting so payroll is right. Reminders go out the morning before and the morning of the cutoff to anyone with items left.
      </p>
      <div className="grid gap-stack md:grid-cols-2">
        {groups.map((g) => (
          <GroupCard key={g.userId ?? "senior"} g={g} periodEnd={period.end} mine={g.userId === me.userId || (g.userId === null && me.divisionIds === null)} />
        ))}
      </div>
      {punches.length > 0 && (
        <Card className="py-0">
          <CardContent className="px-4 py-3">
            <h3 className="mb-2 text-title-card font-semibold">Missing punches to fix</h3>
            <ul className="divide-y text-sm">
              {punches.map((p) => (
                <li key={p.shiftId} className="flex flex-wrap items-center justify-between gap-stack py-row">
                  <div>
                    <div className="font-medium">{p.scribeName}</div>
                    <div className="text-muted-foreground text-xs tabular-nums">
                      {formatDay(p.startsAt.slice(0, 10))} · {formatTime(p.startsAt, p.timezone)} to {formatTime(p.endsAt, p.timezone)} · {p.providerName}
                    </div>
                  </div>
                  <Badge variant="warning">{p.problem === "no_clock_in" ? "No clock-in" : "No clock-out"}</Badge>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground mt-2 text-xs">Fix times on the Today tab (pick the day), mark a no-show or excuse it, or ask the scribe to send a time card correction.</p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function GroupCard({ g, periodEnd, mine }: { g: CloseChecklistGroup; periodEnd: string; mine: boolean }) {
  const toast = useToast();
  const sign = useAct((signed: boolean) => post("/api/payroll/close/sign", { periodEnd, signed }), ["time_card"]);
  const left = closeItems(g);
  const items: [number, string, string][] = [
    [g.correctionsWaiting, plural(g.correctionsWaiting, "time card correction") + " waiting", "/time-cards"],
    [g.missingPunches, plural(g.missingPunches, "missing punch", "missing punches"), "/attendance?tab=close"],
    [g.overtimeToApprove, plural(g.overtimeToApprove, "overtime approval") + " waiting", "/attendance?tab=overtime"],
    [g.freeClocksWaiting, plural(g.freeClocksWaiting, "clock-in") + " with no shift to review", "/attendance?tab=review"],
  ];
  return (
    <Card className="py-0">
      <CardContent className="space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-stack">
          <div>
            <div className="font-medium">{g.name}</div>
            {g.divisions.length > 0 && <div className="text-muted-foreground text-xs">{g.divisions.join(", ")}</div>}
          </div>
          {g.signedOffAt ? (
            <Badge variant="success">
              <CheckCircle2 /> Signed off
            </Badge>
          ) : left ? (
            <Badge variant="warning">{plural(left, "item")} left</Badge>
          ) : (
            <Badge variant="secondary">Nothing waiting</Badge>
          )}
        </div>
        <ul className="space-y-1 text-sm">
          {items.map(([n, text, href]) =>
            n ? (
              <li key={text}>
                <a href={href} className="text-link underline-offset-2 hover:underline">
                  {text}
                </a>
              </li>
            ) : null,
          )}
        </ul>
        {g.signedOffAt && (
          <p className="text-muted-foreground text-xs">
            {g.signedOffBy} signed off {new Date(g.signedOffAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
          </p>
        )}
        {mine && (
          <Button
            size="sm"
            variant={g.signedOffAt ? "ghost" : "default"}
            loading={sign.isPending}
            onClick={() => sign.mutate(!g.signedOffAt, { onSuccess: () => toast(g.signedOffAt ? "Sign-off taken back." : "Signed off for this pay period."), onError: (e) => toast(errText(e)) })}
          >
            <ClipboardCheck /> {g.signedOffAt ? "Take back sign-off" : left ? "Sign off anyway" : "Sign off"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

// ---- Attendance points (TIM5) ------------------------------------------------

export function PointsView() {
  const q = usePoints();
  const [open, setOpen] = useState<string | null>(null);
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError)
    return (
      <Card className="py-0">
        <QueryError message="Couldn't load attendance points." onRetry={() => q.refetch()} />
      </Card>
    );
  const { enabled, policy, scribes } = q.data;
  if (!enabled)
    return (
      <Card>
        <EmptyState icon={Gauge} title="Attendance points are off">
          Turn them on in Settings, under Attendance, and pick how many points each late arrival, no-show and call-out is worth.
        </EmptyState>
      </Card>
    );
  return (
    <div className="space-y-3">
      <p className="text-sm">
        Late {policy.pointsLate} · No-show {policy.pointsNoShow} · Call-out {policy.pointsCallOut}. Points roll off after {policy.pointsRollOffMonths} months
        {policy.pointsAlertAt > 0 ? `; senior managers are told at ${policy.pointsAlertAt}` : ""}. Excused absences don't count.
      </p>
      {!scribes.length ? (
        <Card>
          <EmptyState icon={Gauge} title="No attendance points">Late arrivals, no-shows and call-outs add points here.</EmptyState>
        </Card>
      ) : (
        <Card className="py-0">
          <ul className="divide-y">
            {scribes.map((s) => (
              <li key={s.scribeId} className="px-4 py-row">
                <button type="button" className="flex w-full items-center justify-between gap-stack text-left" aria-expanded={open === s.scribeId} onClick={() => setOpen(open === s.scribeId ? null : s.scribeId)}>
                  <span className="font-medium">{s.scribeName}</span>
                  <span className="flex items-center gap-stack">
                    <span className="text-muted-foreground text-xs">{plural(s.lines.length, "occurrence")}</span>
                    <Badge variant={s.overLimit ? "destructive" : "secondary"} className="tabular-nums">
                      {s.total} pts
                    </Badge>
                  </span>
                </button>
                {open === s.scribeId && (
                  <ul className="mt-2 space-y-1 text-sm">
                    {s.lines.map((l, i) => (
                      <li key={i} className="flex flex-wrap justify-between gap-stack">
                        <span>
                          <span className="tabular-nums">{formatDay(l.date)}</span> · {POINT_KIND_LABELS[l.kind]} <span className="text-muted-foreground text-xs">{l.label}</span>
                        </span>
                        <span className="text-muted-foreground text-xs tabular-nums">
                          {l.points} pts · rolls off {formatDay(l.rollsOffOn)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
