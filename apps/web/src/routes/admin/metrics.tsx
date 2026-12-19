/**
 * Metrics (UI round 3, W8). Four tabs that share one pinned date range (DAT1, DAT2):
 * - Coverage: tiles with change against the previous range (REP3) that open what's behind them
 *   (REP4), fill rate by week with a target line and week dates (REP2), the 8-week forecast strip
 *   (DAT4), likely-unfilled shifts, unfilled shifts and coverage commitments.
 * - Divisions: side by side, publish lead time, coverage per provider, call-out patterns.
 * - People: hours per scribe and per site (sorted, top ten, overtime line: DAT7), leaving soon,
 *   utilisation, chief workload, overtime spend, headcount.
 * - Automation: what Roster did on its own; zero rows hidden behind Show all (REP1).
 * Every card exports its own numbers from its ⋯ menu (DAT9); charts have View as table (DAT8).
 * Share makes a one-page summary to print or save as PDF (REP6).
 */
import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Share2 } from "lucide-react";
import { AUTOMATION_KINDS, MINUTES_SAVED_PER_AUTOMATION, yearAgoRange, type AutomationKind, type MetricsSummary } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { QueryError } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { NumberField } from "@/components/ui/field";
import { GoalsCard } from "@/features/leadership/today-cards";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat } from "@/components/ui/stat";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TabsContent } from "@/components/ui/tabs";
import { get } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";
import { LeavingSoonCard } from "@/features/directory/departures";
import { errorMessage, formatDateTime } from "@/features/directory/shared";
import { useReports } from "@/features/reports/api";
import { BarList, CHART_MAIN, CHART_MARK, ChartCard, InfoTip, Num, tooFewPoints } from "@/features/reports/chart-kit";
import { ForecastCard, UnfilledRiskCard } from "@/features/reports/forecast-card";
import { PRESETS, RangeBar, previousRange, rangeDays, type Range } from "@/features/reports/range-bar";
import { CallOutsCard, DivisionsCard, HeadcountCard, ProvidersCard, RoiCard, SpendCard } from "@/features/reports/reports-section";
import { openSummary } from "@/features/reports/share-summary";
import { CommitmentsCard, LeadTimeCard, UtilisationCard, WorkloadCard } from "@/features/client-reports/metrics-cards";

export const AUTOMATION_LABELS: Record<AutomationKind, string> = {
  provider_notice: "Provider notices",
  shift_reminder: "Shift reminders",
  announcement: "Announcements",
  booking_invite: "Booking invites",
  lda_request: "Last day available (LDA) requests",
  suggestion_approved: "Suggestions approved",
  task_from_email: "Tasks from email",
  task_from_whatsapp: "Tasks from WhatsApp",
  pickup_email: "Pickup emails",
  provider_preview: "Provider weekly previews",
  task_auto_closed: "Tasks closed automatically",
  rule_fired: "Automation rules run",
};

const TABS = ["coverage", "divisions", "people", "automation"] as const;
type Tab = (typeof TABS)[number];

const useMetrics = (range: Range, enabled = true) =>
  useQuery({
    // Shift changes refetch the dashboard live.
    queryKey: liveKey("shift", "metrics", range),
    queryFn: () => get<MetricsSummary>(`/api/metrics?from=${range.from}&to=${range.to}`),
    placeholderData: (prev) => prev,
    enabled,
  });

export function MetricsPage() {
  const [range, setRange] = useState<Range>(PRESETS[0]!.range());
  const [tab, setTab] = usePageTab(TABS, "coverage");
  const metrics = useMetrics(range);
  const m = metrics.data;
  // REP3: tiles compare with the same number of days just before; MET7: or with last year.
  const [compare, setCompare] = useState(false);
  const base = compare ? yearAgoRange(range) : previousRange(range);
  const b = useMetrics(base).data;
  const vs = compare ? "vs last year" : "vs previous period";
  const reports = useReports(range, tab !== "automation");
  const r = reports.data;
  const jump = (to: Tab, id?: string) => {
    setTab(to);
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Metrics"
        description="See how well shifts are covered, how the team is doing, and how much admin time automation saves."
        actions={
          <Button variant="outline" disabled={!m} onClick={() => m && openSummary({ m, b, vs, range, reports: r })}>
            <Share2 /> Share a summary
          </Button>
        }
      />

      <RangeBar range={range} onRangeChange={setRange} compare={compare} onCompareChange={setCompare} busy={metrics.isFetching && !!m} />

      {metrics.isError && <QueryError className="rounded-card border" message={errorMessage(metrics.error)} onRetry={() => metrics.refetch()} />}

      <PageTabs
        label="Metrics sections"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "coverage", label: "Coverage", count: m?.shifts.open },
          { value: "divisions", label: "Divisions" },
          { value: "people", label: "People" },
          { value: "automation", label: "Automation" },
        ]}
      >
        <div className={cn("transition-opacity", metrics.isFetching && metrics.isPlaceholderData && "opacity-60")}>
          <TabsContent value="coverage" className="space-y-4 pt-4">
            <div className="grid grid-cols-2 gap-stack lg:grid-cols-3">
              <Tile
                label="Fill rate"
                info="Shifts with a scribe assigned, out of all shifts in the range that weren't cancelled."
                value={m ? (m.shifts.fillRate === null ? "–" : Math.round(m.shifts.fillRate * 100)) : null}
                unit={m?.shifts.fillRate != null ? "%" : undefined}
                hint={m && `${m.shifts.assigned} of ${m.shifts.total} shifts covered`}
                change={m && b ? pointsChange(m.shifts.fillRate, b.shifts.fillRate, vs) : undefined}
                onClick={() => jump("coverage", "fill-by-week")}
              />
              <Tile
                label="Unfilled shifts"
                info="Shifts in the range that are still open."
                value={m ? m.shifts.open : null}
                hint={m && (m.shifts.open ? "Show them" : "Every shift is covered")}
                change={m && b ? countChange(m.shifts.open, b.shifts.open, true, vs) : undefined}
                onClick={() => jump("coverage", "unfilled")}
              />
              <Tile
                label="Time to fill"
                info="Middle value of the time from a shift opening to a scribe taking it, over open shifts filled in this range. Half filled faster, half slower."
                value={m ? hoursValue(m.timeToFill.medianHours).value : null}
                unit={m ? hoursValue(m.timeToFill.medianHours).unit : undefined}
                hint={m && (m.timeToFill.filled ? `Middle of ${m.timeToFill.filled} filled open shifts` : "No open shifts filled yet")}
                change={m && b ? countChange(m.timeToFill.medianHours, b.timeToFill.medianHours, true, vs) : undefined}
              />
            </div>

            <FillByWeek m={m} />

            <div className="grid items-start gap-group lg:grid-cols-2">
              <ForecastCard />
              <UnfilledRiskCard limit={5} />
            </div>

            <div className="grid items-start gap-group lg:grid-cols-2">
              <UnfilledCard m={m} />
              <CommitmentsCard />
            </div>
          </TabsContent>

          <TabsContent value="divisions" className="space-y-4 pt-4">
            {/* Division goals (SEN3, docs/adr/0048): weekly progress; set them on Leadership. */}
            <GoalsCard division={null} />
            <DivisionsCard r={r} />
            <LeadTimeCard range={range} />
            <div className="grid items-start gap-group lg:grid-cols-2">
              <ProvidersCard r={r} />
              <CallOutsCard r={r} />
            </div>
          </TabsContent>

          <TabsContent value="people" className="space-y-4 pt-4">
            <div className="grid items-start gap-group lg:grid-cols-2">
              <HoursCard
                title="Hours per scribe"
                rows={m?.hoursByScribe}
                mark={r ? { value: Math.round(r.weeklyHoursLimit * (rangeDays(range) / 7)), label: `Overtime past ${Math.round(r.weeklyHoursLimit * (rangeDays(range) / 7))} h` } : null}
                info={r ? `Assigned hours in the range. The dashed line is the ${r.weeklyHoursLimit} h weekly limit times the weeks in the range.` : "Assigned hours in the range."}
              />
              <HoursCard title="Hours per site" rows={m?.hoursBySite} series info="Assigned hours at each site in the range. Each site keeps its color on every chart." />
            </div>
            <LeavingSoonCard />
            <div className="grid items-start gap-group lg:grid-cols-2">
              <UtilisationCard range={range} />
              <div className="grid gap-group">
                <SpendCard r={r} />
                <HeadcountCard r={r} />
              </div>
            </div>
            <WorkloadCard range={range} />
          </TabsContent>

          <TabsContent value="automation" className="space-y-4 pt-4">
            <div className="grid grid-cols-2 gap-stack lg:grid-cols-3">
              <Tile
                label="Admin time saved"
                info="Estimated from the minutes each automated email, reminder or announcement would take by hand."
                value={m ? m.automation.estimatedHoursSaved : null}
                unit="h"
                hint={m && `From ${m.automation.total} automated actions (estimate)`}
                change={m && b ? countChange(m.automation.estimatedHoursSaved, b.automation.estimatedHoursSaved, false, vs) : undefined}
              />
              <Tile label="Automated actions" info="Emails, reminders, announcements, tasks and rules Roster ran on its own in this range." value={m ? m.automation.total : null} change={m && b ? countChange(m.automation.total, b.automation.total, false, vs) : undefined} />
            </div>
            <AutomationCard m={m} />
            <RoiCard />
          </TabsContent>
        </div>
      </PageTabs>
    </div>
  );
}

// ---- Tiles (REP3, REP4, DAT6) -------------------------------------------------------------

type Change = { value: string; direction: "up" | "down" | "flat"; good?: boolean } | undefined;

function hoursValue(h: number | null): { value: string | number; unit?: string } {
  if (h === null) return { value: "–" };
  if (h < 1) return { value: Math.round(h * 60), unit: "min" };
  if (h < 48) return { value: h, unit: "h" };
  return { value: Math.round(h / 24), unit: "days" };
}

/** Fill rate change in percentage points. */
export function pointsChange(now: number | null, before: number | null, vs: string): Change {
  if (now === null || before === null) return undefined;
  const d = Math.round((now - before) * 100);
  if (d === 0) return { value: `Same ${vs}`, direction: "flat" };
  return { value: `${d > 0 ? "up" : "down"} ${Math.abs(d)} points ${vs}`, direction: d > 0 ? "up" : "down", good: d > 0 };
}

/** Change in percent; lowerIsBetter for unfilled shifts and time to fill. */
export function countChange(now: number | null, before: number | null, lowerIsBetter: boolean, vs: string): Change {
  if (now === null || before === null) return undefined;
  if (before === 0) return now === 0 ? { value: `Same ${vs}`, direction: "flat" } : { value: `up from 0 ${vs}`, direction: "up", good: !lowerIsBetter };
  const c = Math.round(((now - before) / before) * 100);
  if (c === 0) return { value: `Same ${vs}`, direction: "flat" };
  return { value: `${c > 0 ? "up" : "down"} ${Math.abs(c)}% ${vs}`, direction: c > 0 ? "up" : "down", good: lowerIsBetter ? c < 0 : c > 0 };
}

/** A Stat tile with its info tip beside it (the tile itself may be a button, so the tip sits outside it). */
function Tile({ info, value, ...props }: Omit<React.ComponentProps<typeof Stat>, "value"> & { info: string; value: string | number | null }) {
  return (
    <div className="relative min-w-0">
      <Stat {...props} value={value === null ? <Skeleton className="inline-block h-6 w-12 align-middle" /> : value} className="h-full w-full pr-9" />
      {/* 24px: it sits on top of the tile's own button, so it needs a full-size target (WCAG 2.5.8). */}
      <span className="absolute top-2.5 right-2.5">
        <InfoTip className="size-6" label={`How ${String(props.label).toLowerCase()} is worked out`}>{info}</InfoTip>
      </span>
    </div>
  );
}

// ---- Fill rate by week (REP2, DAT3, DAT8) --------------------------------------------------

const TARGET_KEY = "roster.metrics.fillTarget";
function useFillTarget(): [number, (n: number) => void] {
  const [t, setT] = useState(() => {
    const n = Number(localStorage.getItem(TARGET_KEY));
    return n >= 1 && n <= 100 ? n : 95;
  });
  return [
    t,
    (n) => {
      setT(n);
      try {
        localStorage.setItem(TARGET_KEY, String(n));
      } catch {
        /* private mode */
      }
    },
  ];
}

function FillByWeek({ m }: { m: MetricsSummary | undefined }) {
  const [target, setTarget] = useFillTarget();
  const weeks = m?.weekly ?? [];
  const rate = (w: MetricsSummary["weekly"][number]) => (w.total ? Math.round((w.assigned / w.total) * 100) : 0);
  return (
    <ChartCard
      id="fill-by-week"
      title="Fill rate by week"
      description={`Share of shifts with a scribe, weeks starting Monday.${tooFewPoints(weeks.length) ? "" : " The dashed line is your target."}`}
      info="For each week: shifts with a scribe assigned out of all shifts that week that weren't cancelled."
      chart={!tooFewPoints(weeks.length)}
      table={m && (() => ({ title: "Fill rate by week", columns: ["Week of", "Fill rate (%)", "Covered", "Shifts"], rows: weeks.map((w) => [formatDate(w.weekStart, "dayYear"), rate(w), w.assigned, w.total]) }))}
      actions={
        <label className="text-muted-foreground flex items-center gap-inner text-xs font-medium">
          Target
          <NumberField aria-label="Fill rate target" className="w-24" unit="%" min={1} max={100} value={target} onValueChange={(v) => typeof v === "number" && v >= 1 && v <= 100 && setTarget(v)} />
        </label>
      }
    >
      {!m ? (
        <Skeleton className="h-40" />
      ) : weeks.length === 0 ? (
        <p className="text-sm">No shifts in this range.</p>
      ) : tooFewPoints(weeks.length) ? (
        // DAT3: one or two weeks read better as a sentence than as a lonely bar.
        <p className="text-sm">
          {weeks.map((w, i) => (
            <span key={w.weekStart}>
              {i > 0 && " "}
              The week of {formatDate(w.weekStart)} had <span className="font-semibold tabular-nums">{rate(w)}%</span> of its shifts covered ({w.assigned} of {w.total})
              {rate(w) >= target ? ", on target." : `, ${target - rate(w)} points under your ${target}% target.`}
            </span>
          ))}
        </p>
      ) : (
        <WeekBars weeks={weeks} target={target} rate={rate} />
      )}
    </ChartCard>
  );
}

function WeekBars({ weeks, target, rate }: { weeks: MetricsSummary["weekly"]; target: number; rate: (w: MetricsSummary["weekly"][number]) => number }) {
  const [picked, setPicked] = useState<string | null>(null);
  const labelEvery = Math.ceil(weeks.length / 8);
  return (
    <div>
      <div className="relative flex h-40 items-end justify-center gap-inner border-b pt-5" role="list" aria-label="Fill rate by week">
        <div className="pointer-events-none absolute inset-x-0 top-5 bottom-0" aria-hidden>
          <span className="text-muted-foreground bg-card absolute top-0 left-0 -translate-y-1/2 pr-1 text-xs tabular-nums">100%</span>
          <div className="absolute inset-x-0 border-t-2 border-dashed" style={{ bottom: `${target}%`, borderColor: CHART_MARK }} />
          <span className="bg-card absolute right-0 translate-y-1/2 pl-1 text-xs font-medium tabular-nums" style={{ bottom: `${target}%`, color: CHART_MARK }}>
            Target {target}%
          </span>
        </div>
        {weeks.map((w) => {
          const v = rate(w);
          const open = picked === w.weekStart;
          return (
            <button
              key={w.weekStart}
              type="button"
              role="listitem"
              aria-label={`Week of ${formatDate(w.weekStart)}: ${v}%, ${w.assigned} of ${w.total} shifts`}
              onClick={() => setPicked(open ? null : w.weekStart)}
              onBlur={() => setPicked(null)}
              className="group relative flex h-full max-w-16 flex-1 items-end"
            >
              <span className="relative w-full rounded-t-[4px] transition-opacity group-hover:opacity-80" style={{ height: `${Math.max(v, 1)}%`, background: CHART_MAIN }}>
                {weeks.length <= 12 && <span className="text-muted-foreground absolute -top-4.5 left-1/2 -translate-x-1/2 text-xs tabular-nums group-hover:invisible">{v}%</span>}
              </span>
              <span className={cn("bg-popover pointer-events-none absolute bottom-full left-1/2 z-sticky mb-1 -translate-x-1/2 rounded-control border px-2 py-1 text-xs whitespace-nowrap shadow-raised", open ? "block" : "hidden group-hover:block group-focus-visible:block")}>
                <span className="block font-medium">{v}%</span>
                <span className="text-muted-foreground block">
                  {formatDate(w.weekStart)} · {w.assigned} of {w.total}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {/* REP2: the week's date under each bar (every other one when there are many). */}
      <div className="text-muted-foreground mt-1 flex justify-center gap-inner text-xs" aria-hidden>
        {weeks.map((w, i) => (
          <span key={w.weekStart} className="max-w-16 flex-1 truncate text-center tabular-nums">
            {i % labelEvery === 0 ? formatDate(w.weekStart).replace(/^\w+, /, "") : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

// ---- Lists ------------------------------------------------------------------------------

function UnfilledCard({ m }: { m: MetricsSummary | undefined }) {
  return (
    <ChartCard
      id="unfilled"
      flush
      title="Unfilled shifts"
      description="Open shifts in this range, soonest first."
      info="Shifts in the range with no scribe assigned. Cancelled shifts aren't counted."
      table={m && (() => ({ title: "Unfilled shifts", columns: ["When", "Site", "Provider"], rows: m.unfilled.map((s) => [formatDateTime(s.startsAt), s.site.name, s.provider.name]) }))}
    >
      {!m ? (
        <Skeleton className="mx-5 mb-5 h-6" />
      ) : m.unfilled.length === 0 ? (
        <p className="px-5 pb-5 text-sm">Every shift is covered.</p>
      ) : (
        <>
          <Table scrollLabel="Unfilled shifts table">
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">When</TableHead>
                <TableHead>Site</TableHead>
                <TableHead className="pr-5">Provider</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {m.unfilled.slice(0, 10).map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="pl-5 whitespace-nowrap">{formatDateTime(s.startsAt)}</TableCell>
                  <TableCell>{s.site.name}</TableCell>
                  <TableCell className="pr-5">{s.provider.name}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <p className="text-muted-foreground border-t px-5 py-2 text-xs">
            {m.unfilled.length > 10 ? `And ${m.unfilled.length - 10} more. ` : ""}
            <Link to="/coverage#open-shifts" className="text-link underline-offset-4 hover:underline">
              Fill them on Open shifts
            </Link>
          </p>
        </>
      )}
    </ChartCard>
  );
}

function HoursCard({ title, rows, mark, info, series }: { title: string; rows: MetricsSummary["hoursByScribe"] | undefined; mark?: { value: number; label: string } | null; info: string; series?: boolean }) {
  return (
    <ChartCard
      title={title}
      info={info}
      chart
      table={rows && (() => ({ title, columns: ["Name", "Hours", "Shifts"], rows: rows.map((r) => [r.name, r.hours, r.shifts]) }))}
    >
      {!rows ? (
        <Skeleton className="h-24" />
      ) : (
        <BarList label={title} unit="h" mark={mark} rows={rows.map((r) => ({ id: r.id, name: r.name, value: r.hours, detail: `${r.shifts} shifts`, colorKey: series ? r.id : undefined }))} empty="No assigned shifts in this range." />
      )}
    </ChartCard>
  );
}

function AutomationCard({ m }: { m: MetricsSummary | undefined }) {
  const [all, setAll] = useState(false);
  const rows = AUTOMATION_KINDS.map((k) => ({ k, n: m?.automation.byKind[k] ?? 0 }));
  const used = rows.filter((r) => r.n > 0);
  const shown = all ? rows : used;
  return (
    <ChartCard
      flush
      title="What Roster did on its own"
      description="Minutes saved per item are estimates."
      info="Each kind counts the times Roster sent or did it in this range, times the minutes the same task takes by hand."
      table={m && (() => ({ title: "Automation", columns: ["Kind", "Count", "Minutes each", "Minutes saved"], rows: rows.map(({ k, n }) => [AUTOMATION_LABELS[k], n, MINUTES_SAVED_PER_AUTOMATION[k], n * MINUTES_SAVED_PER_AUTOMATION[k]]) }))}
    >
      {!m ? (
        <Skeleton className="mx-5 mb-5 h-24" />
      ) : used.length === 0 && !all ? (
        // REP1: nothing automated yet says what to turn on, not twelve rows of zeros.
        <div className="space-y-2 px-5 pb-5 text-sm">
          <p>Nothing automated in this range yet.</p>
          <p className="text-muted-foreground">
            Turn on shift reminders, provider notices and the morning open-shift email in{" "}
            <Link to="/settings?page=messaging" className="text-link underline-offset-4 hover:underline">
              Settings
            </Link>
            , or add an automation rule.
          </p>
        </div>
      ) : (
        <Table scrollLabel="Automation table">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Kind</TableHead>
              <TableHead className="text-right">Count</TableHead>
              <TableHead className="pr-5 text-right">Minutes saved</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map(({ k, n }) => (
              <TableRow key={k}>
                <TableCell className="pl-5">
                  {AUTOMATION_LABELS[k]}
                  <span className="text-muted-foreground ml-1 text-xs">({MINUTES_SAVED_PER_AUTOMATION[k]}&nbsp;minutes each)</span>
                </TableCell>
                <TableCell className="text-right">
                  <Num value={n} />
                </TableCell>
                <TableCell className="pr-5 text-right">
                  <Num value={n * MINUTES_SAVED_PER_AUTOMATION[k]} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {m && used.length < rows.length && (
        <div className="border-t px-5 py-2">
          <Button variant="link" size="sm" className="h-auto px-0" onClick={() => setAll(!all)}>
            {all ? "Hide kinds with nothing yet" : `Show all ${rows.length} kinds`}
          </Button>
        </div>
      )}
    </ChartCard>
  );
}
