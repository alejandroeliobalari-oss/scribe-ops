/**
 * Metrics dashboard: fill rate, unfilled shifts, hours per scribe and site, time to fill,
 * automation counts with estimated hours saved, and the "Leaving soon" card.
 * Owned by workstream: Directories, documents and metrics.
 */
import { ExportButton } from "@/features/export/export-button";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AUTOMATION_KINDS, MINUTES_SAVED_PER_AUTOMATION, type AutomationKind, type HoursRow, type MetricsSummary } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { QueryError } from "@/components/empty-state";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { LeavingSoonCard } from "@/features/directory/departures";
import { useFlag } from "@/lib/flags";
import { ReportsSection } from "@/features/reports/reports-section";
import { ForecastCard, UnfilledRiskCard } from "@/features/reports/forecast-card";
import { errorMessage, formatDate, formatDateTime, todayLocal } from "@/features/directory/shared";
import { Switch } from "@/components/ui/switch";
import { yearAgoRange } from "@scribe-ops/shared";
import { CommitmentsCard, LeadTimeCard, UtilisationCard, WorkloadCard } from "@/features/client-reports/metrics-cards";

const AUTOMATION_LABELS: Record<AutomationKind, string> = {
  provider_notice: "Provider Notices",
  shift_reminder: "Shift Reminders",
  announcement: "Announcements",
  booking_invite: "Booking invites",
  lda_request: "LDA Requests",
  suggestion_approved: "Suggestions approved",
  task_from_email: "Tasks from email",
  task_from_whatsapp: "Tasks from WhatsApp",
  pickup_email: "Pickup emails",
  provider_preview: "Provider weekly previews",
  task_auto_closed: "Tasks closed automatically",
  rule_fired: "Automation rules run",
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
  // Year over year (MET7): the same dates last year, shown under each tile.
  const [compare, setCompare] = useState(false);
  const ly = yearAgoRange(range);
  const before = useQuery({
    queryKey: liveKey("shift", "metrics", ly),
    queryFn: () => get<MetricsSummary>(`/api/metrics?from=${ly.from}&to=${ly.to}`),
    enabled: compare,
  });
  const b = compare ? before.data : undefined;
  const reportsOn = useFlag("reports");
  const forecastOn = useFlag("coverage_forecast");

  return (
    <div className="space-y-4">
      <PageHeader
        title="Metrics"
        description="How well shifts are covered and how much admin time automation saves."
        actions={
          m && (
            <ExportButton
              table={() => ({
                title: `Metrics ${range.from} to ${range.to}`,
                columns: ["Group", "Name", "Shifts", "Hours"],
                rows: [
                  ["Total", "All shifts", m.shifts.total, null],
                  ["Total", "Assigned", m.shifts.assigned, null],
                  ["Total", "Open", m.shifts.open, null],
                  ...m.hoursByScribe.map((r) => ["Scribe", r.name, r.shifts, r.hours]),
                  ...m.hoursBySite.map((r) => ["Site", r.name, r.shifts, r.hours]),
                  ...m.weekly.map((w) => ["Week of", w.weekStart, w.total, null]),
                ],
              })}
            />
          )
        }
      />

      <div className="flex flex-wrap items-center gap-stack">
        <ToggleGroup aria-label="Date range">
          {PRESETS.map((p) => {
            const r = p.range();
            const active = r.from === range.from && r.to === range.to;
            return (
              <ToggleGroupItem key={p.label} pressed={active} onClick={() => setRange(r)} className="h-9">
                {p.label}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
        <div className="flex items-center gap-inner">
          <Input type="date" aria-label="From" className="w-38" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
          <span className="text-muted-foreground text-sm">to</span>
          <Input type="date" aria-label="To" className="w-38" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
        </div>
        <label className="flex items-center gap-stack text-sm">
          <Switch checked={compare} onCheckedChange={setCompare} aria-label="Compare with the same dates last year" />
          Compare with last year
        </label>
        {metrics.isFetching && m && <span className="text-muted-foreground text-xs" role="status">Updating…</span>}
      </div>

      {metrics.isError && <QueryError className="rounded-card border" message={errorMessage(metrics.error)} onRetry={() => metrics.refetch()} />}

      <div className={cn("grid gap-stack transition-opacity sm:grid-cols-2 xl:grid-cols-4", metrics.isFetching && metrics.isPlaceholderData && "opacity-60")}>
        <StatTile
          label="Fill rate"
          value={m ? (m.shifts.fillRate === null ? "—" : `${Math.round(m.shifts.fillRate * 100)}%`) : null}
          detail={m && `${m.shifts.assigned} of ${m.shifts.total} shifts covered`}
          change={b && m && yoyPoints(m.shifts.fillRate, b.shifts.fillRate)}
        />
        <StatTile label="Unfilled shifts" value={m ? String(m.shifts.open) : null} detail={m && "Open Shifts in this range"} change={b && m && yoyCount(m.shifts.open, b.shifts.open, true)} />
        <StatTile
          label="Time to fill (median)"
          value={m ? formatHours(m.timeToFill.medianHours) : null}
          detail={m && (m.timeToFill.filled ? `Across ${m.timeToFill.filled} filled Open Shifts` : "No Open Shifts filled yet")}
          change={b && m && yoyCount(m.timeToFill.medianHours, b.timeToFill.medianHours, true)}
        />
        <StatTile
          label="Admin time saved"
          value={m ? `${m.automation.estimatedHoursSaved}\u00a0h` : null}
          hint="Estimated from the minutes each automated email would take by hand"
          detail={m && `${m.automation.total} automated emails and announcements (estimate)`}
          change={b && m && yoyCount(m.automation.estimatedHoursSaved, b.automation.estimatedHoursSaved, false)}
        />
      </div>

      <LeavingSoonCard />

      <CommitmentsCard />

      {forecastOn && (
        <div className="grid items-start gap-group">
          <ForecastCard />
          <UnfilledRiskCard />
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Fill rate by week</CardTitle>
          <CardDescription>Share of shifts with a scribe assigned, weeks starting Monday.</CardDescription>
        </CardHeader>
        <CardContent>{m ? <WeeklyFill weeks={m.weekly} /> : <Skeleton className="h-32" />}</CardContent>
      </Card>

      <div className="grid items-start gap-group lg:grid-cols-2">
        <HoursCard title="Hours per scribe" rows={m?.hoursByScribe} empty="No assigned shifts in this range." />
        <HoursCard title="Hours per site" rows={m?.hoursBySite} empty="No assigned shifts in this range." />
      </div>

      <div className="grid items-start gap-group lg:grid-cols-2">
        <Card className="pb-0">
          <CardHeader>
            <CardTitle>Unfilled shifts</CardTitle>
            <CardDescription>Open Shifts in this range, soonest first.</CardDescription>
          </CardHeader>
          <CardContent className="px-0">
            {!m ? (
              <Skeleton className="mx-5 mb-5 h-6" />
            ) : m.unfilled.length === 0 ? (
              <p className="px-5 pb-5 text-sm">Every shift is covered.</p>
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
            {m && m.unfilled.length > 20 && (
              <p className="text-muted-foreground border-t px-5 py-2 text-xs">
                And {m.unfilled.length - 20} more. See them all on <a href="/open-shifts" className="underline underline-offset-4">Open Shifts</a>.
              </p>
            )}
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
                    <TableRow key={k} className={cn(m && n === 0 && "text-muted-foreground")}>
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

      <section className="space-y-4" aria-labelledby="team-metrics">
        <h2 id="team-metrics" className="text-title-card font-semibold">
          Team
        </h2>
        <div className="grid items-start gap-group lg:grid-cols-2">
          <UtilisationCard range={range} />
          <LeadTimeCard range={range} />
        </div>
        <WorkloadCard range={range} />
      </section>

      {reportsOn && <ReportsSection range={range} />}
    </div>
  );
}

function formatHours(h: number | null): string {
  if (h === null) return "—";
  if (h < 1) return `${Math.round(h * 60)}\u00a0min`;
  if (h < 48) return `${h}\u00a0h`;
  return `${Math.round(h / 24)}\u00a0days`;
}

type Change = { text: string; good: boolean } | null;

/** Fill rate change from last year in percentage points. */
function yoyPoints(now: number | null, before: number | null): Change {
  if (now === null || before === null) return null;
  const d = Math.round((now - before) * 100);
  return { text: `${d >= 0 ? "+" : ""}${d} pts vs last year`, good: d >= 0 };
}

/** Change from last year in percent; lowerIsBetter for unfilled shifts and time to fill. */
function yoyCount(now: number | null, before: number | null, lowerIsBetter: boolean): Change {
  if (now === null || before === null) return null;
  if (before === 0) return now === 0 ? { text: "Same as last year", good: true } : null;
  const c = Math.round(((now - before) / before) * 100);
  return { text: `${c >= 0 ? "+" : ""}${c}% vs last year`, good: lowerIsBetter ? c <= 0 : c >= 0 };
}

function StatTile({ label, value, detail, hint, change }: { label: string; value: string | null; detail?: string | null | false; hint?: string; change?: Change | false | undefined }) {
  return (
    <Card className="gap-inner py-4" title={hint}>
      <CardContent className="grid gap-inner">
        <div className="text-muted-foreground text-sm">{label}</div>
        {value === null ? <Skeleton className="h-8 w-20" /> : <div className="text-3xl leading-tight font-semibold tracking-tight tabular-nums">{value}</div>}
        {detail && <div className="text-muted-foreground text-xs">{detail}</div>}
        {change && <div className={cn("text-xs font-medium", change.good ? "text-success" : "text-destructive")}>{change.text}</div>}
      </CardContent>
    </Card>
  );
}

/** Single-series column chart: one hue, values in a hover tooltip and an accessible table. */
function WeeklyFill({ weeks }: { weeks: MetricsSummary["weekly"] }) {
  if (weeks.length === 0) return <p className="text-sm">No shifts in this range.</p>;
  return (
    <div>
      <div
        className="relative flex h-40 items-end justify-center gap-inner border-b pt-5"
        aria-hidden
      >
        <div className="pointer-events-none absolute inset-x-0 top-5 bottom-0">
          <div className="absolute inset-x-0 top-0 border-t border-dashed" />
          <div className="absolute inset-x-0 top-1/2 border-t border-dashed" />
          <span className="text-muted-foreground bg-card absolute top-0 left-0 -translate-y-1/2 pr-1 text-xs tabular-nums">100%</span>
          <span className="text-muted-foreground bg-card absolute top-1/2 left-0 -translate-y-1/2 pr-1 text-xs tabular-nums">50%</span>
        </div>
        {weeks.map((w) => {
          const rate = w.total ? w.assigned / w.total : 0;
          return (
            <div key={w.weekStart} className="group relative flex h-full max-w-16 flex-1 items-end" title={`Week of ${formatDate(w.weekStart)}: ${Math.round(rate * 100)}% (${w.assigned} of ${w.total})`}>
              <div className="bg-primary relative w-full rounded-t-[4px] transition-opacity group-hover:opacity-80" style={{ height: `${Math.max(rate * 100, 1)}%` }}>
                {weeks.length <= 12 && (
                  <span className="text-muted-foreground absolute -top-4.5 left-1/2 -translate-x-1/2 text-xs tabular-nums group-hover:invisible">
                    {Math.round(rate * 100)}%
                  </span>
                )}
              </div>
              <div className="bg-popover pointer-events-none absolute bottom-full left-1/2 z-sticky mb-1 hidden -translate-x-1/2 rounded-control border px-2 py-1 text-xs whitespace-nowrap shadow-raised group-hover:block">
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
        <thead>
          <tr>
            <th scope="col">Week of</th>
            <th scope="col">Fill rate</th>
            <th scope="col">Shifts covered</th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((w) => (
            <tr key={w.weekStart}>
              <th scope="row">{formatDate(w.weekStart)}</th>
              <td>{w.total ? Math.round((w.assigned / w.total) * 100) : 0}%</td>
              <td>{w.assigned} of {w.total}</td>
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
      <CardContent className="grid gap-stack">
        {!rows ? (
          <Skeleton className="h-24" />
        ) : rows.length === 0 ? (
          <p className="text-sm">{empty}</p>
        ) : (
          rows.slice(0, 15).map((r) => (
            <div key={r.id} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-stack text-sm" title={`${r.name}: ${r.hours}\u00a0h over ${r.shifts} shifts`}>
              <span className="truncate">{r.name}</span>
              <div className="bg-muted h-2 rounded-pill" aria-hidden>
                <div className="bg-primary h-2 rounded-pill" style={{ width: `${(r.hours / max) * 100}%` }} />
              </div>
              <span className="text-muted-foreground w-16 text-right tabular-nums">
                {r.hours}&nbsp;h<span className="sr-only">, {r.shifts} shifts</span>
              </span>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
