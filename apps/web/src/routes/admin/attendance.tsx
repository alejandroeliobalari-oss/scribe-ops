/**
 * Owned by workstream 7. Attendance (docs/adr/0019): who clocked in today, lateness and
 * no-shows, the payroll timesheet per pay period, hours to review, and overtime approvals.
 */
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { AlertTriangle, Check, Clock, MapPin, X } from "lucide-react";
import {
  ATTENDANCE_STATUS_LABELS,
  HOURS_SOURCE_LABELS,
  TIMESHEET_COLUMNS,
  addDaysIso,
  reconcile,
  timesheetRows,
  type AttendanceRow,
  type AttendanceStatus,
  type TimesheetLine,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ExportButton } from "@/features/export/export-button";
import { formatDay, formatTime } from "@/features/calendar/lib";
import { useFlag } from "@/lib/flags";
import { useMe } from "@/lib/auth";
import { ApiError } from "@/lib/api";
import { RunningLateList } from "@/features/open-shifts/shift-tools";
import { PayPeriodCloseView, PointsView } from "@/features/payroll/attendance-tabs";
import { post, useAct, useAttendance, useAttendanceSettings, useFreeClocks, useOvertime, useReliability, useTimesheet } from "@/features/attendance/api";

const STATE_VARIANT: Record<AttendanceRow["state"], "success" | "warning" | "destructive" | "secondary" | "info" | "outline"> = {
  present: "success",
  late: "warning",
  no_show: "destructive",
  excused: "secondary",
  missing: "destructive",
  upcoming: "outline",
  working: "info",
};

const todayIso = () => new Date().toLocaleDateString("en-CA");
const dayStart = (date: string) => new Date(`${date}T00:00:00`).toISOString();
const errText = (e: unknown) => ((e instanceof ApiError ? (e.body as { message?: string } | null)?.message : null) ?? "Something went wrong. Try again.");

export function AttendancePage() {
  const [params, setParams] = useSearchParams();
  const overtimeOn = useFlag("overtime_approval");
  const tab = params.get("tab") ?? "today";
  const overtime = useOvertime(overtimeOn);
  const pending = (overtime.data ?? []).filter((o) => o.status === "pending").length;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Attendance"
        description="Scribes clock in and out from their portal. Late, no-show and missed clock-ins show here; the timesheet is what goes to payroll."
      />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="today">Today</TabsTrigger>
          <TabsTrigger value="timesheet">Timesheet</TabsTrigger>
          <TabsTrigger value="review">Review hours</TabsTrigger>
          <TabsTrigger value="reliability">Reliability</TabsTrigger>
          <TabsTrigger value="close">Close pay period</TabsTrigger>
          <TabsTrigger value="points">Points</TabsTrigger>
          {overtimeOn && (
            <TabsTrigger value="overtime">
              Overtime {pending > 0 && <TabsCount>{pending}</TabsCount>}
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="today" className="space-y-4 pt-4">
          <RunningLateList />
          <DayView />
        </TabsContent>
        <TabsContent value="timesheet" className="pt-4">
          <TimesheetView />
        </TabsContent>
        <TabsContent value="review" className="pt-4">
          <ReviewView />
        </TabsContent>
        <TabsContent value="reliability" className="pt-4">
          <ReliabilityView />
        </TabsContent>
        <TabsContent value="close" className="pt-4">
          <PayPeriodCloseView />
        </TabsContent>
        <TabsContent value="points" className="pt-4">
          <PointsView />
        </TabsContent>
        {overtimeOn && (
          <TabsContent value="overtime" className="pt-4">
            <OvertimeView />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}

// ---- Today ------------------------------------------------------------------

function DayView() {
  const [date, setDate] = useState(todayIso());
  const q = useAttendance(dayStart(date), dayStart(addDaysIso(date, 1)));
  const rows = q.data ?? [];
  const counts = useMemo(() => {
    const c: Partial<Record<AttendanceRow["state"], number>> = {};
    for (const r of rows) c[r.state] = (c[r.state] ?? 0) + 1;
    return c;
  }, [rows]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-stack">
        <div className="space-y-1">
          <Label htmlFor="att-day">Day</Label>
          <Input id="att-day" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40" />
        </div>
        <div className="flex flex-wrap gap-inner pb-1.5">
          {(["working", "present", "late", "missing", "no_show"] as const).map((s) =>
            counts[s] ? (
              <Badge key={s} variant={STATE_VARIANT[s]}>
                {ATTENDANCE_STATUS_LABELS[s]} {counts[s]}
              </Badge>
            ) : null,
          )}
        </div>
      </div>
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <Card className="py-0">
          <QueryError message="Couldn't load attendance." onRetry={() => q.refetch()} />
        </Card>
      ) : !rows.length ? (
        <Card>
          <EmptyState icon={Clock} title="No shifts this day">
            Shifts with a scribe show here once the day comes.
          </EmptyState>
        </Card>
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scribe</TableHead>
                <TableHead>Shift</TableHead>
                <TableHead>Clocked</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Mark</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <DayRow key={r.shiftId} r={r} />
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

function DayRow({ r }: { r: AttendanceRow }) {
  const toast = useToast();
  const mark = useAct((status: AttendanceStatus) => post(`/api/attendance/shifts/${r.shiftId}/mark`, { status }));
  const set = (status: AttendanceStatus) =>
    mark.mutate(status, { onSuccess: () => toast(`${r.scribeName}: ${ATTENDANCE_STATUS_LABELS[status]}`), onError: (e) => toast(errText(e)) });
  return (
    <TableRow>
      <TableCell className="font-medium">{r.scribeName}</TableCell>
      <TableCell>
        <div className="tabular-nums">
          {formatTime(r.startsAt, r.timezone)} to {formatTime(r.endsAt, r.timezone)}
        </div>
        <div className="text-muted-foreground text-xs">
          {r.providerName} · {r.siteName}
        </div>
      </TableCell>
      <TableCell className="tabular-nums">
        {r.clockInAt ? formatTime(r.clockInAt, r.timezone) : "–"}
        {r.clockOutAt ? ` to ${formatTime(r.clockOutAt, r.timezone)}` : ""}
        {!!r.earlyMinutes && (
          <div className="text-warning-foreground text-xs">Early by {r.earlyMinutes}&nbsp;min (before the clock-in window)</div>
        )}
        {r.farFromSite && (
          <div className="text-warning-foreground flex items-center gap-inner text-xs">
            <MapPin className="size-3" aria-hidden /> {r.distanceMeters != null ? `${(r.distanceMeters / 1000).toFixed(1)} km from the site` : "No location"}
          </div>
        )}
      </TableCell>
      <TableCell>
        <Badge variant={STATE_VARIANT[r.state]}>
          {ATTENDANCE_STATUS_LABELS[r.state]}
          {r.state === "late" && r.lateMinutes ? ` ${r.lateMinutes}\u00a0min` : ""}
        </Badge>
        {r.note && <div className="text-muted-foreground mt-1 text-xs">{r.note}</div>}
      </TableCell>
      <TableCell className="text-right">
        {r.state !== "upcoming" && (
          <div className="flex justify-end gap-inner">
            {r.state !== "no_show" && (
              <Button size="sm" variant="outline" disabled={mark.isPending} onClick={() => set("no_show")}>
                No-show
              </Button>
            )}
            {r.state !== "excused" && (
              <Button size="sm" variant="ghost" disabled={mark.isPending} onClick={() => set("excused")}>
                Excuse
              </Button>
            )}
            {(r.state === "no_show" || r.state === "excused" || r.state === "missing") && (
              <Button size="sm" variant="ghost" disabled={mark.isPending} onClick={() => set("present")}>
                Was there
              </Button>
            )}
          </div>
        )}
      </TableCell>
    </TableRow>
  );
}

// ---- Timesheet ---------------------------------------------------------------

function PeriodPicker({ start, end, onChange }: { start: string; end: string; onChange: (s: string, e: string) => void }) {
  const len = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
  return (
    <div className="flex flex-wrap items-end gap-stack">
      <Button size="sm" variant="outline" onClick={() => onChange(addDaysIso(start, -len), addDaysIso(end, -len))}>
        Previous period
      </Button>
      <div className="space-y-1">
        <Label htmlFor="ts-start">From</Label>
        <Input id="ts-start" type="date" value={start} onChange={(e) => e.target.value && onChange(e.target.value, end)} className="w-40" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="ts-end">To</Label>
        <Input id="ts-end" type="date" value={end} onChange={(e) => e.target.value && onChange(start, e.target.value)} className="w-40" />
      </div>
      <Button size="sm" variant="outline" onClick={() => onChange(addDaysIso(start, len), addDaysIso(end, len))}>
        Next period
      </Button>
    </div>
  );
}

function usePeriod() {
  const [period, setPeriod] = useState<{ start?: string; end?: string }>({});
  const q = useTimesheet(period.start, period.end);
  return { q, start: q.data?.period.start ?? period.start ?? "", end: q.data?.period.end ?? period.end ?? "", set: (start: string, end: string) => setPeriod({ start, end }) };
}

function TimesheetView() {
  const { q, start, end, set } = usePeriod();
  const t = q.data;
  const fmtH = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-stack">
        {start && <PeriodPicker start={start} end={end} onChange={set} />}
        {t && (
          <ExportButton
            label="Export for payroll"
            table={() => ({ title: `Timesheet ${t.period.start} to ${t.period.end}`, columns: [...TIMESHEET_COLUMNS], rows: timesheetRows(t.lines) })}
          />
        )}
      </div>
      {t && !t.correctionsIncluded && (
        <p className="text-muted-foreground text-xs">Approved time card corrections will be used here once that feature is live.</p>
      )}
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <Card className="py-0">
          <QueryError message="Couldn't build the timesheet." onRetry={() => q.refetch()} />
        </Card>
      ) : !t?.totals.length ? (
        <Card>
          <EmptyState icon={Clock} title="No hours worked in this period yet" />
        </Card>
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scribe</TableHead>
                <TableHead className="text-right">Shifts</TableHead>
                <TableHead className="text-right">Scheduled h</TableHead>
                <TableHead className="text-right">Paid h</TableHead>
                <TableHead className="text-right">Overtime h</TableHead>
                <TableHead>Check</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {t.totals.map((x) => (
                <TableRow key={x.scribeId}>
                  <TableCell className="font-medium">
                    {x.scribeName}
                    {x.employeeId && <span className="text-muted-foreground ml-1 text-xs">#{x.employeeId}</span>}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{x.shifts}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtH(x.scheduledHours)}</TableCell>
                  <TableCell className="text-right font-medium tabular-nums">{fmtH(x.hours)}</TableCell>
                  <TableCell className="text-right tabular-nums">{x.overtimeHours ? <span className="text-warning-foreground">{fmtH(x.overtimeHours)}</span> : "0"}</TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-inner">
                      {x.unclocked > 0 && <Badge variant="warning">{x.unclocked} not clocked</Badge>}
                      {!!x.holidayHours && <Badge variant="info">Holiday {fmtH(x.holidayHours)}&nbsp;h</Badge>}
                      {!!x.weekendHours && <Badge variant="outline">Weekend {fmtH(x.weekendHours)}&nbsp;h</Badge>}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

// ---- Review hours (reconciliation and clock-ins with no shift) ----------------

function ReviewView() {
  const { q, start, end, set } = usePeriod();
  const settings = useAttendanceSettings();
  const free = useFreeClocks();
  const toast = useToast();
  const review = useAct(({ id, approve }: { id: string; approve: boolean }) => post(`/api/attendance/free/${id}/review`, { approve }));
  const minutes = settings.data?.reconcileMinutes ?? 30;
  const lines = q.data ? reconcile(q.data.lines, minutes) : [];
  const freeById = new Map((free.data ?? []).map((f) => [f.id, f]));
  const describe = (l: TimesheetLine) =>
    l.shiftId.startsWith("free:")
      ? "Clocked with no shift"
      : l.source === "scheduled"
        ? "Nobody clocked in; paid as scheduled"
        : `${l.differenceMinutes > 0 ? "+" : ""}${l.differenceMinutes}\u00a0min against the schedule`;
  return (
    <div className="space-y-3">
      <p className="text-sm">
        Shifts nobody clocked, clock times more than {minutes} minutes off the schedule, and clock-ins with no shift (staff meetings, trainings). Clock-ins with no shift count
        right away; mark them reviewed or take them off.
      </p>
      {start && <PeriodPicker start={start} end={end} onChange={set} />}
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <Card className="py-0">
          <QueryError message="Couldn't load hours to review." onRetry={() => q.refetch()} />
        </Card>
      ) : !lines.length ? (
        <Card>
          <EmptyState icon={Check} title="Nothing to review in this period" />
        </Card>
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scribe</TableHead>
                <TableHead>When</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Hours</TableHead>
                <TableHead>Why</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l) => {
                const freeId = l.shiftId.startsWith("free:") ? l.shiftId.slice(5) : null;
                const f = freeId ? freeById.get(freeId) : undefined;
                return (
                  <TableRow key={l.shiftId}>
                    <TableCell className="font-medium">{l.scribeName}</TableCell>
                    <TableCell className="tabular-nums">
                      {formatDay(l.date)} · {formatTime(l.clockInAt ?? l.startsAt, l.timezone)}
                      {l.providerName && <div className="text-muted-foreground text-xs">{l.providerName}</div>}
                    </TableCell>
                    <TableCell>{l.timeCode ?? "–"}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {l.hours} <span className="text-muted-foreground text-xs">/ {l.scheduledHours}</span>
                    </TableCell>
                    <TableCell className="text-sm">
                      {describe(l)}
                      <div className="text-muted-foreground text-xs">{HOURS_SOURCE_LABELS[l.source]}</div>
                    </TableCell>
                    <TableCell className="text-right">
                      {freeId &&
                        (f?.approval === "approved" ? (
                          <Badge variant="success">Reviewed</Badge>
                        ) : (
                          <div className="flex justify-end gap-inner">
                            <Button size="sm" variant="outline" onClick={() => review.mutate({ id: freeId, approve: true }, { onError: (e) => toast(errText(e)) })}>
                              <Check /> Reviewed
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => review.mutate({ id: freeId, approve: false }, { onSuccess: () => toast("Taken off the timesheet"), onError: (e) => toast(errText(e)) })}
                            >
                              <X /> Don't pay
                            </Button>
                          </div>
                        ))}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

// ---- Reliability -------------------------------------------------------------

function ReliabilityView() {
  const [days, setDays] = useState(30);
  const to = dayStart(addDaysIso(todayIso(), 1));
  const from = dayStart(addDaysIso(todayIso(), -days + 1));
  const q = useReliability(from, to);
  return (
    <div className="space-y-3">
      <div className="flex gap-inner">
        {[30, 60, 90].map((n) => (
          <Button key={n} size="sm" variant={days === n ? "secondary" : "ghost"} aria-pressed={days === n} onClick={() => setDays(n)}>
            Last {n}&nbsp;days
          </Button>
        ))}
      </div>
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : q.isError ? (
        <Card className="py-0">
          <QueryError message="Couldn't load reliability." onRetry={() => q.refetch()} />
        </Card>
      ) : !q.data?.length ? (
        <Card>
          <EmptyState icon={Clock} title="No worked shifts in this range" />
        </Card>
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scribe</TableHead>
                <TableHead className="text-right">Shifts</TableHead>
                <TableHead className="text-right">Late</TableHead>
                <TableHead className="text-right">Avg minutes late</TableHead>
                <TableHead className="text-right">No-shows</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.map((r) => (
                <TableRow key={r.scribeId}>
                  <TableCell className="font-medium">{r.scribeName}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.shifts}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.late}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.avgLateMinutes || "–"}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.noShows ? <span className="text-destructive font-medium">{r.noShows}</span> : 0}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
    </div>
  );
}

// ---- Overtime approvals --------------------------------------------------------

function OvertimeView() {
  const q = useOvertime();
  const me = useMe();
  const toast = useToast();
  const senior = me.role === "account_manager" || me.role === "senior_chief";
  const decide = useAct(({ id, approve }: { id: string; approve: boolean }) => post(`/api/attendance/overtime/${id}/${approve ? "approve" : "deny"}`));
  if (q.isPending) return <Skeleton className="h-32" />;
  if (q.isError)
    return (
      <Card className="py-0">
        <QueryError message="Couldn't load overtime approvals." onRetry={() => q.refetch()} />
      </Card>
    );
  if (!q.data?.length)
    return (
      <Card>
        <EmptyState icon={Check} title="No overtime to approve">
          When a shift goes over the overtime limit, it waits here for a Senior Chief Scribe or Account Manager.
        </EmptyState>
      </Card>
    );
  return (
    <div className="space-y-2">
      {q.data.map((o) => (
        <Card key={o.id} className="py-0">
          <CardContent className="flex flex-wrap items-center justify-between gap-stack px-4 py-3">
            <div className="min-w-0">
              <div className="font-medium">{o.scribeName}</div>
              <div className="text-sm">{o.shiftLabel}</div>
              <div className="text-warning-foreground flex items-center gap-inner text-xs">
                <AlertTriangle className="size-3" aria-hidden /> {o.reason}
              </div>
              {o.requestedByName && <div className="text-muted-foreground text-xs">Assigned by {o.requestedByName}</div>}
            </div>
            {o.status === "pending" ? (
              senior ? (
                <div className="flex gap-inner">
                  <Button size="sm" onClick={() => decide.mutate({ id: o.id, approve: true }, { onSuccess: () => toast("Overtime approved"), onError: (e) => toast(errText(e)) })}>
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => decide.mutate({ id: o.id, approve: false }, { onSuccess: () => toast("Denied. The shift is open again."), onError: (e) => toast(errText(e)) })}
                  >
                    Deny
                  </Button>
                </div>
              ) : (
                <Badge variant="requested">Waiting for approval</Badge>
              )
            ) : (
              <Badge variant={o.status === "approved" ? "success" : "cancelled"}>
                {o.status === "approved" ? "Approved" : "Denied"}
                {o.decidedByName ? ` by ${o.decidedByName}` : ""}
              </Badge>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
