/**
 * Metrics dashboard: fill rate, unfilled shifts, hours per scribe and site, time to fill,
 * automation counts with estimated hours saved, and the "Leaving soon" card.
 * Owned by workstream: Directories, documents and metrics.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AUTOMATION_KINDS, MINUTES_SAVED_PER_AUTOMATION, type AutomationKind, type HoursRow, type MetricsSummary } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { LeavingSoonCard } from "@/features/directory/departures";
import { errorMessage, formatDate, formatDateTime, todayLocal } from "@/features/directory/shared";

const AUTOMATION_LABELS: Record<AutomationKind, string> = {
  provider_notice: "Provider Notices",
  shift_reminder: "Shift Reminders",
  announcement: "Announcements",
  booking_invite: "Booking invites",
  lda_request: "LDA Requests",
  suggestion_approved: "Suggestions approved",
  task_from_email: "Tasks from email",
};

const shiftDays = (date: string, n: number) => {
  const [y, m, d] = date.split("-").map(Number);
  const x = new Date(y!, m! - 1, d! + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

const PRESETS = [
  { label: "Last 4 weeks", range: () => ({ from: shiftDays(todayLocal(), -27), to: todayLocal() }) },
  { label: "Last 12 weeks", range: () => ({ from: shiftDays(todayLocal(), -83), to: todayLocal() }) },
  { label: "Next 4 weeks", range: () => ({ from: todayLocal(), to: shiftDays(todayLocal(), 27) }) },
];

export function MetricsPage() {
  const [range, setRange] = useState(PRESETS[0]!.range());
  // Shift changes refetch the dashboard live.
  const metrics = useQuery({
    queryKey: liveKey("shift", "metrics", range),
    queryFn: () => get<MetricsSummary>(`/api/metrics?from=${range.from}&to=${range.to}`),
    placeholderData: (prev) => prev,
  });
  const m = metrics.data;

  return (
    <div className="space-y-4">
      <PageHeader title="Metrics" description="How well shifts are covered and how much admin time automation saves." />

      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => {
          const r = p.range();
          const active = r.from === range.from && r.to === range.to;
          return (
            <Button key={p.label} size="sm" variant={active ? "secondary" : "ghost"} aria-pressed={active} onClick={() => setRange(r)}>
              {p.label}
            </Button>
          );
        })}
        <div className="flex items-center gap-1.5">
          <Input type="date" aria-label="From" className="h-8 w-36" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
          <span className="text-muted-foreground text-sm">to</span>
          <Input type="date" aria-label="To" className="h-8 w-36" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
        </div>
      </div>

      {metrics.isError && <p className="text-destructive text-sm">{errorMessage(metrics.error)}</p>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Fill rate"
          value={m ? (m.shifts.fillRate === null ? "—" : `${Math.round(m.shifts.fillRate * 100)}%`) : null}
          detail={m && `${m.shifts.assigned} of ${m.shifts.total} shifts covered`}
        />
        <StatTile label="Unfilled shifts" value={m ? String(m.shifts.open) : null} detail={m && "Open Shifts in this range"} />
        <StatTile
          label="Time to fill (median)"
          value={m ? formatHours(m.timeToFill.medianHours) : null}
          detail={m && (m.timeToFill.filled ? `Across ${m.timeToFill.filled} filled Open Shifts` : "No Open Shifts filled yet")}
        />
        <StatTile
          label="Admin time saved"
          value={m ? `${m.automation.estimatedHoursSaved} h` : null}
          detail={m && `${m.automation.total} automated emails and announcements (estimate)`}
        />
      </div>

      <LeavingSoonCard />

      <Card>
        <CardHeader>
          <CardTitle>Fill rate by week</CardTitle>
          <CardDescription>Share of shifts with a scribe assigned, weeks starting Monday.</CardDescription>
        </CardHeader>
        <CardContent>{m ? <WeeklyFill weeks={m.weekly} /> : <Skeleton className="h-32" />}</CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <HoursCard title="Hours per scribe" rows={m?.hoursByScribe} empty="No assigned shifts in this range." />
        <HoursCard title="Hours per site" rows={m?.hoursBySite} empty="No assigned shifts in this range." />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="pb-0">
          <CardHeader>
            <CardTitle>Unfilled shifts</CardTitle>
            <CardDescription>Open Shifts in this range, soonest first.</CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            {!m ? (
              <Skeleton className="mx-5 mb-5 h-6" />
            ) : m.unfilled.length === 0 ? (
              <p className="text-muted-foreground px-5 pb-5 text-sm">Every shift is covered.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">When</TableHead>
                    <TableHead>Site</TableHead>
                    <TableHead>Provider</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {m.unfilled.slice(0, 20).map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="pl-5">{formatDateTime(s.startsAt)}</TableCell>
                      <TableCell>{s.site.name}</TableCell>
                      <TableCell>{s.provider.name}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {m && m.unfilled.length > 20 && <p className="text-muted-foreground px-5 py-2 text-xs">And {m.unfilled.length - 20} more.</p>}
          </CardContent>
        </Card>

        <Card className="pb-0">
          <CardHeader>
            <CardTitle>Automation</CardTitle>
            <CardDescription>Work the app did for you. Minutes saved per item are estimates.</CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Kind</TableHead>
                  <TableHead className="text-right">Count</TableHead>
                  <TableHead className="pr-5 text-right">Minutes saved</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {AUTOMATION_KINDS.map((k) => {
                  const n = m?.automation.byKind[k] ?? 0;
                  return (
                    <TableRow key={k}>
                      <TableCell className="pl-5">
                        {AUTOMATION_LABELS[k]}
                        <span className="text-muted-foreground ml-1 text-xs">({MINUTES_SAVED_PER_AUTOMATION[k]} min each)</span>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{m ? n : "…"}</TableCell>
                      <TableCell className="pr-5 text-right tabular-nums">{m ? n * MINUTES_SAVED_PER_AUTOMATION[k] : "…"}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function formatHours(h: number | null): string {
  if (h === null) return "—";
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}

function StatTile({ label, value, detail }: { label: string; value: string | null; detail?: string | null | false }) {
  return (
    <Card className="gap-1 py-4">
      <CardContent className="grid gap-1">
        <div className="text-muted-foreground text-xs font-medium">{label}</div>
        {value === null ? <Skeleton className="h-7 w-20" /> : <div className="text-2xl font-semibold tabular-nums">{value}</div>}
        {detail && <div className="text-muted-foreground text-xs">{detail}</div>}
      </CardContent>
    </Card>
  );
}

/** Single-series column chart: one hue, values in a hover tooltip and an accessible table. */
function WeeklyFill({ weeks }: { weeks: MetricsSummary["weekly"] }) {
  if (weeks.length === 0) return <p className="text-muted-foreground text-sm">No shifts in this range.</p>;
  return (
    <div>
      <div className="flex h-36 items-end justify-center gap-1.5 border-b" role="img" aria-label="Weekly fill rate">
        {weeks.map((w) => {
          const rate = w.total ? w.assigned / w.total : 0;
          return (
            <div key={w.weekStart} className="group relative flex h-full max-w-16 flex-1 items-end" title={`Week of ${formatDate(w.weekStart)}: ${Math.round(rate * 100)}% (${w.assigned} of ${w.total})`}>
              <div className="bg-primary w-full rounded-t-[4px] transition-opacity group-hover:opacity-80" style={{ height: `${Math.max(rate * 100, 1)}%` }} />
              <div className="bg-popover pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-md border px-2 py-1 text-xs whitespace-nowrap shadow-sm group-hover:block">
                <div className="font-medium">{Math.round(rate * 100)}%</div>
                <div className="text-muted-foreground">
                  {formatDate(w.weekStart)} · {w.assigned}/{w.total}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="text-muted-foreground mt-1 flex justify-between text-xs">
        <span>{formatDate(weeks[0]!.weekStart)}</span>
        {weeks.length > 1 && <span>{formatDate(weeks[weeks.length - 1]!.weekStart)}</span>}
      </div>
      <table className="sr-only">
        <caption>Fill rate by week</caption>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.weekStart}>
              <th>{w.weekStart}</th>
              <td>{w.total ? Math.round((w.assigned / w.total) * 100) : 0}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HoursCard({ title, rows, empty }: { title: string; rows: HoursRow[] | undefined; empty: string }) {
  const max = Math.max(1, ...(rows ?? []).map((r) => r.hours));
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-2">
        {!rows ? (
          <Skeleton className="h-24" />
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">{empty}</p>
        ) : (
          rows.slice(0, 15).map((r) => (
            <div key={r.id} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-sm" title={`${r.name}: ${r.hours} h over ${r.shifts} shifts`}>
              <span className="truncate">{r.name}</span>
              <div className="bg-muted h-2 rounded-full">
                <div className="bg-primary h-2 rounded-full" style={{ width: `${(r.hours / max) * 100}%` }} />
              </div>
              <span className="text-muted-foreground w-16 text-right tabular-nums">{r.hours} h</span>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
