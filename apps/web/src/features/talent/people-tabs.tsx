/**
 * People page tabs for round two (workstream 5, docs/adr/0029): Hiring (PEO2 hires needed per
 * Division and retention by hiring month, PEO9), Quality (PEO3 chart audits and PEO4 provider
 * ratings), and Coaching (PEO8 goals and follow-ups).
 */
import { useState } from "react";
import { Link } from "react-router";
import { ArrowDownRight, ArrowRight, ArrowUpRight, BadgeCheck, Briefcase, Target } from "lucide-react";
import { COACHING_STATUS_LABELS, type CohortRow, type CoachingGoalView, type HiringDivision } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDay } from "@/features/calendar/lib";
import { patch } from "@/lib/api";
import { useAct } from "@/features/attendance/api";
import { errText } from "@/features/people/scribe-panel";
import { fmtScore, useCoaching, useCohorts, useHiring, useQuality } from "./api";

// ---- Hiring (PEO2) and retention by hiring month (PEO9) --------------------------

export function HiringTab() {
  const [weeks, setWeeks] = useState(12);
  const q = useHiring(weeks);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-stack">
        <p className="max-w-reading text-sm">
          Regular schedules nobody will work (no regular scribe, or theirs is leaving), plus open shifts, less trainees going solo, turned into people. Each hire must be solo by the week they're needed, so the offer goes out
          {q.data ? ` ${q.data.settings.trainingWeeks + q.data.settings.recruitingWeeks}\u00a0weeks before` : " earlier"}. Change the numbers in Settings &gt; People.
        </p>
        <div className="space-y-1">
          <Label htmlFor="hire-weeks">Look ahead</Label>
          <NativeSelect id="hire-weeks" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} className="w-36">
            {[8, 12, 16, 26].map((w) => (
              <option key={w} value={w}>
                {w} weeks
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <Card className="py-0">
          <QueryError message="Couldn't work out hiring needs." onRetry={() => q.refetch()} />
        </Card>
      ) : (
        <div className="grid gap-stack lg:grid-cols-2">
          {q.data.divisions.map((d) => (
            <DivisionHiring key={d.divisionId ?? "none"} d={d} />
          ))}
        </div>
      )}
      <Cohorts />
    </div>
  );
}

function DivisionHiring({ d }: { d: HiringDivision }) {
  const peak = Math.max(1, ...d.weeks.map((w) => w.gapHours));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-stack text-base">
          {d.name}
          {d.hires ? <Badge variant={d.plan.some((p) => p.late) ? "destructive" : "warning"}>Hire {d.hires}</Badge> : <Badge variant="success">No hires needed</Badge>}
        </CardTitle>
        <CardDescription>
          {d.departures ? `${d.departures} leaving in this time. ` : ""}
          {Math.round(Math.max(0, ...d.weeks.map((w) => w.demandHours)))} regular hours a week at most.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {d.plan.length > 0 && (
          <ol className="space-y-1 text-sm">
            {d.plan.map((p) => (
              <li key={p.n} className="flex flex-wrap items-baseline gap-x-stack">
                <span className="font-medium">Hire {p.n}:</span>
                <span>offer by {formatDay(p.offerBy)}</span>
                <span className="text-muted-foreground">· start {formatDay(p.startBy)} · solo {formatDay(p.soloBy)}</span>
                {p.late && <Badge variant="late">Late</Badge>}
              </li>
            ))}
          </ol>
        )}
        <div aria-label={`Uncovered hours per week in ${d.name}`} role="img" className="flex h-16 items-end gap-0.5">
          {d.weeks.map((w) => (
            <div
              key={w.weekStart}
              title={`Week of ${formatDay(w.weekStart)}: ${Math.round(w.gapHours)}\u00a0h uncovered, ${w.traineesReady} trainees solo, ${w.hiresNeeded} to hire`}
              className={w.hiresNeeded ? "bg-warning flex-1 rounded-control" : "bg-muted flex-1 rounded-control"}
              style={{ height: `${Math.max(4, (w.gapHours / peak) * 100)}%` }}
            />
          ))}
        </div>
        <p className="text-muted-foreground text-xs">Uncovered hours per week, from this week. Orange weeks need a hire.</p>
      </CardContent>
    </Card>
  );
}

function pct(n: number | null) {
  return n == null ? <span className="text-muted-foreground">–</span> : <span className={n < 70 ? "text-warning-foreground" : undefined}>{n}%</span>;
}

function CohortTable({ rows, first }: { rows: CohortRow[]; first: string }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{first}</TableHead>
          <TableHead className="text-right">Hires</TableHead>
          <TableHead className="text-right">Stayed 90 days</TableHead>
          <TableHead className="text-right">Stayed 180 days</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell className="font-medium">{r.label}</TableCell>
            <TableCell className="text-right tabular-nums">{r.hires}</TableCell>
            <TableCell className="text-right tabular-nums" title={`${r.kept90} of ${r.eligible90}`}>
              {pct(r.rate90)}
            </TableCell>
            <TableCell className="text-right tabular-nums" title={`${r.kept180} of ${r.eligible180}`}>
              {pct(r.rate180)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Cohorts() {
  const q = useCohorts();
  const [by, setBy] = useState<"byMonth" | "byTrainer" | "bySite">("byMonth");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Retention by hiring month</CardTitle>
        <CardDescription>Of the scribes who started each month, how many were still here 90 and 180 days later. Uses Start date and Last Day Available; trainer and site come from their training shifts.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="cohort-by">Group by</Label>
          <NativeSelect id="cohort-by" value={by} onChange={(e) => setBy(e.target.value as typeof by)} className="w-44">
            <option value="byMonth">Hiring month</option>
            <option value="byTrainer">Trainer</option>
            <option value="bySite">Training site</option>
          </NativeSelect>
        </div>
        {q.isPending ? (
          <Skeleton className="h-24" />
        ) : q.isError ? (
          <QueryError message="Couldn't load retention." onRetry={() => q.refetch()} />
        ) : !q.data[by].length ? (
          <EmptyState icon={Briefcase} title="No hires in the last 18 months">
            Add Start dates to scribes to see this.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <CohortTable rows={q.data[by]} first={by === "byMonth" ? "Started" : by === "byTrainer" ? "Trainer" : "Site"} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---- Quality (PEO3, PEO4) ------------------------------------------------------------

export function TrendIcon({ trend }: { trend: "up" | "down" | "flat" | null }) {
  if (!trend) return null;
  const Icon = trend === "up" ? ArrowUpRight : trend === "down" ? ArrowDownRight : ArrowRight;
  return (
    <span className={trend === "down" ? "text-warning-foreground inline-flex items-center gap-0.5" : trend === "up" ? "text-success inline-flex items-center gap-0.5" : "text-muted-foreground inline-flex items-center gap-0.5"}>
      <Icon className="size-3.5" aria-hidden />
      <span className="text-xs">{trend === "up" ? "Improving" : trend === "down" ? "Slipping" : "Steady"}</span>
    </span>
  );
}

export function QualityTab() {
  const q = useQuality();
  const [filter, setFilter] = useState<"all" | "below" | "audited">("below");
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError)
    return (
      <Card className="py-0">
        <QueryError message="Couldn't load quality scores." onRetry={() => q.refetch()} />
      </Card>
    );
  const { settings, rows } = q.data;
  const below = rows.filter((r) => r.belowTarget);
  const shown = filter === "below" ? below : filter === "audited" ? rows.filter((r) => r.count || r.providerRatings) : rows;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-stack">
        <p className="max-w-reading text-sm">
          QAA Eval scores (target {fmtScore(settings.qualityTarget, settings.qualityScale)}) and providers' ratings from their schedule link. Log a QAA Eval on the scribe's profile. Numbers and short notes only, never patient details.
        </p>
        <div className="space-y-1">
          <Label htmlFor="quality-filter">Show</Label>
          <NativeSelect id="quality-filter" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="w-48">
            <option value="below">Below target ({below.length})</option>
            <option value="audited">Audited or rated</option>
            <option value="all">Everyone</option>
          </NativeSelect>
        </div>
      </div>
      {!shown.length ? (
        <Card>
          <EmptyState icon={BadgeCheck} title={filter === "below" ? "Nobody is below target" : "No audits yet"}>
            Open a scribe's profile and choose Log a QAA Eval.
          </EmptyState>
        </Card>
      ) : (
        <ul className="grid gap-stack md:grid-cols-2 xl:grid-cols-3">
          {shown.map((r) => (
            <li key={r.scribeId}>
              <Card className="py-0">
                <CardContent className="space-y-1 px-4 py-3">
                  <div className="flex items-start justify-between gap-stack">
                    <Link to={`/scribes/${r.scribeId}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    {r.belowTarget && <Badge variant="warning">Below target</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-stack gap-y-inner text-sm">
                    <span>
                      <span className="text-muted-foreground">Average </span>
                      <span className="font-medium tabular-nums">{fmtScore(r.average, settings.qualityScale)}</span>
                    </span>
                    <TrendIcon trend={r.trend} />
                    <span className="text-muted-foreground text-xs">
                      {r.count} audit{r.count === 1 ? "" : "s"}
                      {r.latestOn ? `, last ${formatDay(r.latestOn)}` : ""}
                    </span>
                  </div>
                  {r.providerRatings > 0 && (
                    <div className="text-sm">
                      <span className="text-muted-foreground">Providers </span>
                      <span className="font-medium tabular-nums">{r.providerRating} / 5</span>
                      <span className="text-muted-foreground text-xs"> from {r.providerRatings} rating{r.providerRatings === 1 ? "" : "s"}</span>
                    </div>
                  )}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- Coaching (PEO8) -------------------------------------------------------------------

const DUE_BADGE: Record<NonNullable<CoachingGoalView["due"]>, { label: string; variant: "destructive" | "warning" | "info" | "secondary" }> = {
  overdue: { label: "Overdue", variant: "destructive" },
  today: { label: "Due today", variant: "warning" },
  soon: { label: "This week", variant: "info" },
  later: { label: "Later", variant: "secondary" },
};

export function CoachingRow({ g, showScribe = true }: { g: CoachingGoalView; showScribe?: boolean }) {
  const toast = useToast();
  const update = useAct((body: Record<string, unknown>) => patch(`/api/talent/coaching/${g.id}`, body), ["scribe"]);
  const due = g.due ? DUE_BADGE[g.due] : null;
  return (
    <li className="flex flex-wrap items-start justify-between gap-stack py-row">
      <div className="min-w-0 space-y-0.5">
        {showScribe && (
          <Link to={`/scribes/${g.scribeId}`} className="text-sm font-medium hover:underline">
            {g.scribeName}
          </Link>
        )}
        <div className="text-sm">{g.goal}</div>
        <div className="text-muted-foreground text-xs">
          {g.status === "open" ? `Follow up ${formatDay(g.followUpOn)}` : `${COACHING_STATUS_LABELS[g.status]}${g.closedAt ? ` ${formatDay(g.closedAt.slice(0, 10))}` : ""}`} · {g.ownerName}
          {g.outcome ? ` · ${g.outcome}` : ""}
        </div>
      </div>
      <div className="flex items-center gap-inner">
        {due && <Badge variant={due.variant}>{due.label}</Badge>}
        {g.status === "open" ? (
          <>
            <Button size="sm" variant="outline" disabled={update.isPending} onClick={() => update.mutate({ status: "met" }, { onError: (e) => toast(errText(e)) })}>
              Met
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={update.isPending}
              onClick={() => {
                const next = new Date(Date.parse(`${g.followUpOn < new Date().toISOString().slice(0, 10) ? new Date().toISOString().slice(0, 10) : g.followUpOn}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
                update.mutate({ followUpOn: next }, { onSuccess: () => toast(`Next follow-up ${formatDay(next)}`), onError: (e) => toast(errText(e)) });
              }}
            >
              +2 weeks
            </Button>
          </>
        ) : (
          <Badge variant={g.status === "met" ? "success" : "secondary"}>{COACHING_STATUS_LABELS[g.status]}</Badge>
        )}
      </div>
    </li>
  );
}

export function CoachingTab() {
  const q = useCoaching({ open: true });
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError)
    return (
      <Card className="py-0">
        <QueryError message="Couldn't load coaching goals." onRetry={() => q.refetch()} />
      </Card>
    );
  return (
    <div className="space-y-3">
      <p className="text-sm">Open coaching goals, soonest follow-up first. You get a reminder on the day. Add goals on a scribe's profile.</p>
      {!q.data.length ? (
        <Card>
          <EmptyState icon={Target} title="No open coaching goals">
            Open a scribe's profile and add a goal with a follow-up date.
          </EmptyState>
        </Card>
      ) : (
        <Card className="py-0">
          <CardContent className="px-4">
            <ul className="divide-y">
              {q.data.map((g) => (
                <CoachingRow key={g.id} g={g} />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}


