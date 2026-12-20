/**
 * Owned by workstream 7. Attendance (docs/adr/0019): who clocked in today, lateness and
 * no-shows, the payroll timesheet per pay period, hours to review, and overtime approvals.
 */
import { useMemo, useState } from "react";
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Clock, MapPin, X } from "lucide-react";
import {
  ATTENDANCE_STATUS_LABELS,
  HOURS_SOURCE_LABELS,
  TIMESHEET_COLUMNS,
  addDaysIso,
  reconcile,
  timesheetRows,
  zonedInstant,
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
import { TabsContent } from "@/components/ui/tabs";
import { PageTabs } from "@/components/ui/page-tabs";
import { DataTable } from "@/components/ui/data-table";
import { Stat, StatStrip } from "@/components/ui/stat";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { useSectionTab } from "@/features/people/section-tab";
import { cn } from "@/lib/utils";
import { ExportButton } from "@/features/export/export-button";
import { formatDay, formatTime } from "@/features/calendar/lib";
import { useFlag } from "@/lib/flags";
import { useMe } from "@/lib/auth";
import { ApiError } from "@/lib/api";
import { RunningLateList } from "@/features/open-shifts/shift-tools";
import { PayPeriodCloseView, PointsView } from "@/features/payroll/attendance-tabs";
import { post, useAct, useAttendance, useAttendanceSettings, useFreeClocks, useOvertime, useReliability, useTimesheet } from "@/features/attendance/api";
import { orgToday, orgZone } from "@/lib/org-zone";

const STATE_VARIANT: Record<AttendanceRow["state"], "success" | "secondary" | "info" | "outline"> = {
  present: "success",
  late: "secondary",
  no_show: "secondary",
  excused: "secondary",
  missing: "secondary",
  upcoming: "outline",
  working: "info",
};
/** Attendance states that have a status color (TOK11). */
const STATUS_OF: Partial<Record<AttendanceRow["state"], Status>> = { late: "late", no_show: "callout", missing: "open", present: "done", excused: "cancelled" };

// Critique R8 / TDY3: the day is the company's (its own zone, docs/adr/0068), like Today and the Calendar, not this
// device's. On a device in another zone, the device's midnight pulled in yesterday's late shifts
// as "Not in" while Today, using the company zone, said nobody was missing.
const todayIso = () => orgToday();
const dayStart = (date: string) => zonedInstant(date, 0, orgZone()).toISOString();
const errText = (e: unknown) => ((e instanceof ApiError ? (e.body as { message?: string } | null)?.message : null) ?? "That didn't work. Check your connection and try again.");

const TABS = ["today", "timesheet", "review", "reliability", "close", "points", "overtime"] as const;

export function AttendancePage() {
  const overtimeOn = useFlag("overtime_approval");
  const [tab, setTab] = useSectionTab(TABS, "today");
  const overtime = useOvertime(overtimeOn);
  const pending = (overtime.data ?? []).filter((o) => o.status === "pending").length;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Attendance"
        description="Check who is late, missing or hasn't clocked in, and send the timesheet to payroll."
      />
      <PageTabs
        label="Attendance sections"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "today", label: "Today" },
          { value: "timesheet", label: "Timesheet" },
          { value: "review", label: "Review hours" },
          { value: "reliability", label: "Reliability" },
          { value: "close", label: "Close pay period" },
          { value: "points", label: "Points" },
          { value: "overtime", label: "Overtime", count: pending, hidden: !overtimeOn },
        ]}
      >
        <TabsContent value="today" className="space-y-4 pt-2">
          <RunningLateList />
          <DayView />
        </TabsContent>
        <TabsContent value="timesheet" className="pt-2">
          <TimesheetView />
        </TabsContent>
        <TabsContent value="review" className="pt-2">
          <ReviewView />
        </TabsContent>
        <TabsContent value="reliability" className="pt-2">
          <ReliabilityView />
        </TabsContent>
        <TabsContent value="close" className="pt-2">
          <PayPeriodCloseView />
        </TabsContent>
        <TabsContent value="points" className="pt-2">
          <PointsView />
        </TabsContent>
        {overtimeOn && (
          <TabsContent value="overtime" className="pt-2">
            <OvertimeView />
          </TabsContent>
        )}
      </PageTabs>
    </div>
  );
}

// ---- Today ------------------------------------------------------------------

/** PPL14: tiles that count and filter. "Not in" is a shift that started with nobody clocked in. */
type Tile = "on_time" | "late" | "missing" | "no_show";
const TILES: { key: Tile; label: string; states: AttendanceRow["state"][] }[] = [
  { key: "on_time", label: "On time", states: ["present", "working"] },
  { key: "late", label: "Late", states: ["late"] },
  { key: "missing", label: "Not in", states: ["missing"] },
  { key: "no_show", label: "No-show", states: ["no_show"] },
];

function DayView() {
  const [date, setDate] = useState(todayIso());
  const [tile, setTile] = useState<Tile | null>(null);
  const q = useAttendance(dayStart(date), dayStart(addDaysIso(date, 1)));
  const rows = useMemo(() => q.data ?? [], [q.data]);
  const count = (t: Tile) => rows.filter((r) => TILES.find((x) => x.key === t)!.states.includes(r.state)).length;
  const shown = tile ? rows.filter((r) => TILES.find((x) => x.key === tile)!.states.includes(r.state)) : rows;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-stack">
        {/* References review F1: step a day at a time like the Calendar's "‹ Today ›", or pick one. */}
        <div className="space-y-1">
          <Label htmlFor="att-day">Day</Label>
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => (setDate(addDaysIso(date, -1)), setTile(null))}>
              <ChevronLeft />
            </Button>
            <Input id="att-day" type="date" value={date} onChange={(e) => e.target.value && (setDate(e.target.value), setTile(null))} className="w-44" />
            <Button variant="outline" size="icon" aria-label="Next day" onClick={() => (setDate(addDaysIso(date, 1)), setTile(null))}>
              <ChevronRight />
            </Button>
          </div>
        </div>
        {date !== todayIso() && (
          <Button variant="ghost" size="sm" onClick={() => setDate(todayIso())}>
            Back to today
          </Button>
        )}
      </div>
      {q.data && rows.length > 0 && (
        <StatStrip role="group" aria-label="Filter by attendance">
          {TILES.map((t) => (
            <Stat
              key={t.key}
              label={t.label}
              value={count(t.key)}
              onClick={() => setTile(tile === t.key ? null : t.key)}
              className={cn(tile === t.key && "selected")}
              hint={tile === t.key ? "Showing only these. Tap again for all." : undefined}
            />
          ))}
        </StatStrip>
      )}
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
          <DataTable
            label="Attendance"
            rows={shown}
            getRowId={(r) => r.shiftId}
            empty={<EmptyState title="No scribes in this group" action={<Button variant="outline" onClick={() => setTile(null)}>Show everyone</Button>} />}
            defaultSort={{ id: "shift", dir: "asc" }}
            columns={[
              { id: "scribe", header: "Scribe", sortValue: (r) => r.scribeName, cell: (r) => <span className="font-medium">{r.scribeName}</span> },
              {
                id: "shift",
                header: "Shift",
                sortValue: (r) => r.startsAt,
                cell: (r) => (
                  <span className="grid">
                    <span className="tabular-nums">
                      {formatTime(r.startsAt, r.timezone)} to {formatTime(r.endsAt, r.timezone)}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {r.providerName} · {r.siteName}
                    </span>
                  </span>
                ),
              },
              { id: "status", header: "Status", sortValue: (r) => r.state, cell: (r) => <StatusCell r={r} /> },
              { id: "clocked", header: "Clocked", priority: 2, cell: (r) => <ClockedCell r={r} /> },
              { id: "mark", header: <span className="sr-only">Mark</span>, align: "end", cardLabel: false, cell: (r) => <MarkActions r={r} /> },
            ]}
          />
        </Card>
      )}
    </div>
  );
}

function StatusCell({ r }: { r: AttendanceRow }) {
  const status = STATUS_OF[r.state];
  return (
    <span className="grid gap-0.5">
      {status ? (
        <StatusBadge status={status}>
          {ATTENDANCE_STATUS_LABELS[r.state]}
          {r.state === "late" && r.lateMinutes ? ` ${r.lateMinutes}\u00a0min` : ""}
        </StatusBadge>
      ) : (
        <Badge variant={STATE_VARIANT[r.state]}>{ATTENDANCE_STATUS_LABELS[r.state]}</Badge>
      )}
      {r.note && <span className="text-muted-foreground text-xs">{r.note}</span>}
    </span>
  );
}

function ClockedCell({ r }: { r: AttendanceRow }) {
  return (
    <span className="grid tabular-nums">
      <span>
        {r.clockInAt ? formatTime(r.clockInAt, r.timezone) : "–"}
        {r.clockOutAt ? ` to ${formatTime(r.clockOutAt, r.timezone)}` : ""}
      </span>
      {!!r.earlyMinutes && <span className="text-warning-foreground text-xs">Early by {r.earlyMinutes}&nbsp;min (before the clock-in window)</span>}
      {r.farFromSite && (
        <span className="text-warning-foreground flex items-center gap-inner text-xs">
          <MapPin className="size-3" aria-hidden /> {r.distanceMeters != null ? `${(r.distanceMeters / 1000).toFixed(1)} km from the site` : "No location"}
        </span>
      )}
    </span>
  );
}

function MarkActions({ r }: { r: AttendanceRow }) {
  const toast = useToast();
  const mark = useAct((status: AttendanceStatus) => post(`/api/attendance/shifts/${r.shiftId}/mark`, { status }));
  const set = (status: AttendanceStatus) =>
    mark.mutate(status, { onSuccess: () => toast(`${r.scribeName}: ${ATTENDANCE_STATUS_LABELS[status]}.`), onError: (e) => toast(errText(e)) });
  if (r.state === "upcoming") return null;
  return (
    <span className="flex flex-wrap justify-end gap-inner">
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
    </span>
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
          <Table aria-label="Timesheet" pinFirstColumn>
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
          <EmptyState icon={Check} title="No hours to review in this period" />
        </Card>
      ) : (
        <Card className="py-0">
          <Table aria-label="Hours to review" pinFirstColumn>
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
                              onClick={() => review.mutate({ id: freeId, approve: false }, { onSuccess: () => toast("Taken off the timesheet."), onError: (e) => toast(errText(e)) })}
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
          <Table aria-label="Reliability" pinFirstColumn>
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
  const senior = me.permissions.includes("approve_overtime");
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
                  <Button size="sm" onClick={() => decide.mutate({ id: o.id, approve: true }, { onSuccess: () => toast("Overtime approved."), onError: (e) => toast(errText(e)) })}>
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
