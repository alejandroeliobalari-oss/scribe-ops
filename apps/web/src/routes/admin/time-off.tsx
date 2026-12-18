/**
 * Time off: every Time Off Request touching the manager's Providers (docs/adr/0012). Advance
 * requests are approved on arrival and the Coverage Owner fills the Shifts from Open Shifts;
 * Short Notice requests show coverage progress and can be denied while still open. Call-outs
 * (today or tomorrow) can't be denied; the Chief Scribe helps cover them. Each request shows who
 * could cover (OFF1), and covered shifts get a "Say thanks" (POR11). Blackout Dates at the end.
 * Round 3 (CVG13): the notice rules live in the help drawer and each filter shows its count.
 */
import { useState } from "react";
import { Link } from "react-router";
import { CalendarX } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { covered, describeTimes, formatShiftWhen, TIME_OFF_KIND_LABEL, TIME_OFF_STATUS_LABEL, type TimeOffView } from "@scribe-ops/shared";
import { TimeOffReasonsPanel } from "@/features/payroll/time-off-reasons";
import { useCan } from "@/lib/auth";
import { BlackoutPanel, ImpactPanel, ThanksButton } from "@/features/availability/time-off-admin";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Badge, timeOffStatusVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDay } from "@/features/calendar/lib";
import { get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const day = (d: string) => formatDay(d, { weekday: "short", month: "short", day: "numeric" });
const range = (a: string, b: string) => (a === b ? day(a) : `${day(a)} to ${day(b)}`);
type Filter = "open" | "call_outs" | "leaves" | "upcoming" | "all";

const FILTERS = [
  ["open", "Needs coverage"],
  ["call_outs", "Call-outs"],
  ["leaves", "Leaves"],
  ["upcoming", "Upcoming"],
  ["all", "All"],
] as const;

const needsCoverage = (r: TimeOffView) =>
  r.status === "finding_coverage" || r.status === "pending_leave" || ((r.notice === "advance" || r.notice === "leave") && covered(r) < r.shifts.length && r.status === "approved");

const matches = (f: Filter, r: TimeOffView) => (f === "open" ? needsCoverage(r) : f === "call_outs" ? r.notice === "call_out" : f === "leaves" ? r.notice === "leave" : true);

export function TimeOffPage() {
  const [filter, setFilter] = useState<Filter>("open");
  const q = useQuery({
    queryKey: liveKey("time_off", filter === "all" ? "all" : "upcoming"),
    queryFn: () => get<TimeOffView[]>(`/api/time-off${filter === "all" ? "?all=1" : ""}`),
  });
  // Counts come from the upcoming list (shared with Approvals), whichever filter is showing.
  const upcoming = useQuery({ queryKey: liveKey("time_off", "upcoming"), queryFn: () => get<TimeOffView[]>("/api/time-off") });
  const count = (f: Filter) => (f === "all" ? null : (upcoming.data ?? []).filter((r) => matches(f, r)).length);
  const rows = (q.data ?? []).filter((r) => matches(filter, r));
  const reports = useCan("settings");
  return (
    <div className="space-y-4">
      <PageHeader title="Time off" description="Find coverage for scribes' time off, record leave answers from Workday, and set blackout dates. How notice works is under How this works." />
      <ToggleGroup variant="pills" aria-label="Show">
        {FILTERS.map(([v, label]) => {
          const n = count(v);
          return (
            <ToggleGroupItem key={v} pressed={filter === v} onClick={() => setFilter(v)}>
              {label}
              {!!n && <span className="tabular-nums">{n}</span>}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
      {q.isPending ? (
        <Skeleton className="h-32" />
      ) : q.isError ? (
        <Card className="max-w-row py-0">
          <QueryError message="Couldn't load time off requests." onRetry={() => q.refetch()} />
        </Card>
      ) : !rows.length ? (
        <Card>
          <EmptyState icon={CalendarX} title={filter === "open" ? "No time off needs coverage" : "No time off requests"}>
            Scribes ask for time off in their portal.
          </EmptyState>
        </Card>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <Request key={r.id} r={r} />
          ))}
        </div>
      )}
      <BlackoutPanel />
      {reports && <TimeOffReasonsPanel />}
    </div>
  );
}

function Request({ r }: { r: TimeOffView }) {
  const qc = useQueryClient();
  const toast = useToast();
  const deny = useMutation({
    mutationFn: () => post(`/api/time-off/${r.id}/deny`),
    onSuccess: () => toast(`Denied. ${r.scribeName} keeps the shifts nobody took.`),
    onSettled: () => Promise.all(["time_off", "shift"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
  const decideLeave = useMutation({
    mutationFn: (approved: boolean) => post<{ opened: number }>(`/api/time-off/${r.id}/leave`, { approved }),
    onSuccess: (res, approved) =>
      toast(approved ? `Leave recorded as approved. ${res.opened} shift${res.opened === 1 ? "" : "s"} opened for coverage.` : `Leave recorded as not approved. ${r.scribeName} keeps the shifts.`),
    onSettled: () => Promise.all(["time_off", "shift"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
  const done = covered(r);
  const hours = describeTimes(r.startTime, r.endTime);
  const [showImpact, setShowImpact] = useState(false);
  return (
    <Card className="max-w-row py-0">
      <CardContent className="space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-stack">
          <div>
            <div className="font-medium">
              {r.scribeName} · {range(r.startDate, r.endDate)}
              {hours && <span className="text-muted-foreground ml-1.5 text-sm font-normal">{hours}</span>}
            </div>
            {r.reason && <div className="text-muted-foreground text-sm">“{r.reason}”</div>}
          </div>
          <div className="flex flex-wrap gap-inner">
            <Badge variant={r.notice === "call_out" ? "warning" : "secondary"}>{TIME_OFF_KIND_LABEL[r.notice]}</Badge>
            <Badge variant={timeOffStatusVariant(r.status)}>
              {TIME_OFF_STATUS_LABEL[r.status]}
            </Badge>
            {r.shifts.length > 0 && (
              <Badge variant="outline">
                {done} of {r.shifts.length} covered
              </Badge>
            )}
          </div>
        </div>
        {r.shifts.length > 0 && (
          <ul className="divide-y rounded-control border text-sm">
            {r.shifts.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-stack px-3 py-row">
                <span>
                  <span className="tabular-nums">{formatShiftWhen(s)}</span>
                  <span className="text-muted-foreground ml-2 text-xs">
                    {s.providerName} · {s.siteName}
                  </span>
                </span>
                {s.coveredBy ? (
                  <span className="flex items-center gap-inner">
                    <Badge variant="success">Covered by {s.coveredBy}</Badge>
                    {s.coveredById && <ThanksButton scribeId={s.coveredById} scribeName={s.coveredBy} shiftId={s.id} />}
                  </span>
                ) : r.status === "pending_leave" ? (
                  <Badge variant="requested">Pending leave</Badge>
                ) : r.notice === "advance" || r.notice === "leave" ? (
                  <Badge variant="warning">{s.coverageOwner} finding coverage</Badge>
                ) : r.notice === "call_out" && s.coverageOwner ? (
                  <Badge variant="warning">
                    {r.scribeName} and {s.coverageOwner} finding coverage
                  </Badge>
                ) : (
                  <Badge variant="warning">{r.scribeName} finding coverage</Badge>
                )}
              </li>
            ))}
          </ul>
        )}
        {r.status === "pending_leave" && (
          <p className="text-sm">
            A leave of absence is decided in Workday. The shifts stay {r.scribeName}'s, marked Pending leave, until you record the answer here. Approved opens them for coverage.
          </p>
        )}
        {showImpact && <ImpactPanel requestId={r.id} />}
        <div className="flex flex-wrap gap-stack">
          {done < r.shifts.length && (r.status === "finding_coverage" || r.status === "approved") && (
            <Button size="sm" variant="outline" aria-expanded={showImpact} onClick={() => setShowImpact((v) => !v)}>
              {showImpact ? "Hide who could cover" : "Who could cover?"}
            </Button>
          )}
          {r.status === "pending_leave" && (
            <>
              <Button size="sm" loading={decideLeave.isPending && decideLeave.variables === true} onClick={() => decideLeave.mutate(true)}>
                Approved in Workday
              </Button>
              <Button size="sm" variant="ghost" loading={decideLeave.isPending && decideLeave.variables === false} onClick={() => decideLeave.mutate(false)}>
                Not approved
              </Button>
            </>
          )}
          {(r.notice === "advance" || (r.notice === "leave" && r.status === "approved")) && done < r.shifts.length && (
            <Button size="sm" variant="outline" asChild>
              <Link to="/coverage">Fill on Coverage</Link>
            </Button>
          )}
          {r.status === "finding_coverage" && r.notice !== "call_out" && r.notice !== "leave" && (
            <Button size="sm" variant="ghost" loading={deny.isPending} onClick={() => deny.mutate()}>
              Deny
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
