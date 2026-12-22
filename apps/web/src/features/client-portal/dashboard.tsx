/**
 * The client metrics dashboard (docs/adr/0036). What a Client login sees, and what managers see
 * when they preview a Client from the Clients page: scribe hours by day, week and month, the
 * Providers, Divisions and departments that lean on scribes most, coverage, fill rate and on-time
 * starts, plus a monthly summary to download or print for business reviews.
 *
 * Metrics only (Ale, 2026-12-18): no Scribe names, pay, attendance points or personal details.
 */
import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRememberRecord } from "@/features/ease/records";
import { Download, Printer } from "lucide-react";
import { CLIENT_RANGE_LABELS, CLIENT_RANGE_PRESETS, monthLabel, toCsv, type ClientDashboard, type ClientMetric, type ClientPoint, type ClientRangePreset, type ClientTotals, type ExportTable } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { QueryError } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat } from "@/components/ui/stat";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { BarList, CHART_MAIN, ChartCard, InfoTip, Num, tooFewPoints } from "@/features/reports/chart-kit";
import { ApiError, get } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { formatDate, formatDateRange } from "@/lib/format";
import { cn } from "@/lib/utils";
import { todayLocal } from "@/features/directory/shared";
import { MetricHelp } from "./guide";

type Grain = "day" | "week" | "month";
const GRAIN_LABELS: Record<Grain, string> = { day: "Day", week: "Week", month: "Month" };

const pct = (v: number | null) => (v === null ? null : Math.round(v * 100));
const hrs = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });

/** The last 24 months, newest first, for "Pick a month" (CLI5). */
export function recentMonths(today: string, n = 24): string[] {
  const [y, m] = today.split("-").map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
}

export function useClientDashboard(q: { clientId?: string; preset: ClientRangePreset; from?: string; to?: string; month?: string }) {
  const params = new URLSearchParams({ preset: q.preset });
  if (q.clientId) params.set("clientId", q.clientId);
  if (q.preset === "month" && q.month) params.set("month", q.month);
  if (q.preset === "custom" && q.from && q.to) {
    params.set("from", q.from);
    params.set("to", q.to);
  }
  return useQuery({
    queryKey: ["client-dashboard", q.clientId ?? "mine", params.toString()],
    queryFn: () => get<ClientDashboard>(`/api/client-portal/dashboard?${params}`),
    enabled: q.preset !== "custom" || (!!q.from && !!q.to && q.from <= q.to),
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
}

// ---- Changes against the previous period ----------------------------------------------------

type Change = { value: string; direction: "up" | "down" | "flat"; good?: boolean } | undefined;
const VS = "vs previous period";

function countChange(now: number | null, before: number | null): Change {
  if (now === null || before === null) return undefined;
  if (before === 0) return now === 0 ? { value: `Same ${VS}`, direction: "flat" } : { value: `up from 0 ${VS}`, direction: "up", good: true };
  const c = Math.round(((now - before) / before) * 100);
  if (c === 0) return { value: `Same ${VS}`, direction: "flat" };
  return { value: `${c > 0 ? "up" : "down"} ${Math.abs(c)}% ${VS}`, direction: c > 0 ? "up" : "down", good: c > 0 };
}

function pointsChange(now: number | null, before: number | null): Change {
  if (now === null || before === null) return undefined;
  const d = Math.round((now - before) * 100);
  if (d === 0) return { value: `Same ${VS}`, direction: "flat" };
  return { value: `${d > 0 ? "up" : "down"} ${Math.abs(d)} ${Math.abs(d) === 1 ? "point" : "points"} ${VS}`, direction: d > 0 ? "up" : "down", good: d > 0 };
}

function Tile({ info, value, metric, ...props }: Omit<React.ComponentProps<typeof Stat>, "value"> & { info: string; value: string | number | null; metric: ClientMetric }) {
  return (
    <div className="relative min-w-0">
      <Stat {...props} value={value === null ? <span className="text-muted-foreground">–</span> : value} className="h-full pr-9 pb-8 print:pb-3" />
      <span className="absolute top-3 right-3">
        <InfoTip label={`How ${String(props.label).toLowerCase()} is worked out`}>{info}</InfoTip>
      </span>
      {/* ONB6: the plain meaning of each number, any time. */}
      <span className="absolute bottom-2.5 left-4">
        <MetricHelp metric={metric} />
      </span>
    </div>
  );
}

function Tiles({ t, p }: { t: ClientTotals; p: ClientTotals }) {
  return (
    <div className="grid grid-cols-2 gap-stack lg:grid-cols-4" data-testid="client-tiles">
      <Tile metric="hours" label="Scribe hours" value={hrs(t.hours)} unit="h" change={countChange(t.hours, p.hours)} info="Scheduled hours of every shift a scribe covered for your providers in this range. Each scribe hour is an hour your provider didn't spend on documentation." />
      <Tile metric="hoursPerWeek" label="Hours per week" value={hrs(t.hoursPerWeek)} unit="h" change={countChange(t.hoursPerWeek, p.hoursPerWeek)} info="Scribe hours divided by the number of weeks in the range." />
      <Tile metric="coverage" label="Coverage" value={pct(t.coverage)} unit={t.coverage === null ? undefined : "%"} change={pointsChange(t.coverage, p.coverage)} hint={`${t.covered.toLocaleString()} of ${t.requested.toLocaleString()} shifts`} info="Shifts with a scribe out of every shift your providers needed one for. Cancelled shifts don't count." />
      <Tile metric="providers" label="Providers supported" value={t.providers} change={countChange(t.providers, p.providers)} info="Providers who worked with a scribe at least once in this range." />
      <Tile
        metric="fillRate"
        label="Gaps filled"
        value={pct(t.fillRate)}
        unit={t.fillRate === null ? undefined : "%"}
        change={pointsChange(t.fillRate, p.fillRate)}
        hint={t.openedShifts ? `${t.filledShifts} of ${t.openedShifts} reopened shifts` : "No shifts reopened"}
        info="When a scribe couldn't make a shift (time off, a call-out, a new provider), how often another scribe was found."
      />
      <Tile metric="onTime" label="On-time starts" value={pct(t.onTimeRate)} unit={t.onTimeRate === null ? undefined : "%"} change={pointsChange(t.onTimeRate, p.onTimeRate)} hint={t.onTimeBase ? `${t.onTimeBase} shifts with a clock-in` : "No clock-ins yet"} info="Shifts where the scribe clocked in on time, out of shifts with a clock-in. Excused shifts don't count." />
      <Tile metric="clinicDays" label="Clinic days" value={t.clinicDays} change={countChange(t.clinicDays, p.clinicDays)} info="Days with at least one scribe working for your providers." />
      <Tile metric="scribes" label="Scribes on your team" value={t.scribes} info="Different scribes who worked with your providers in this range." />
    </div>
  );
}

// ---- Hours over time -----------------------------------------------------------------------

function Columns({ points }: { points: ClientPoint[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const top = Math.max(...points.map((p) => p.hours), 1);
  const labelEvery = Math.ceil(points.length / 10);
  return (
    <div>
      <div className="relative flex h-44 items-end justify-center gap-px border-b pt-5 sm:gap-inner" role="list" aria-label="Scribe hours over time">
        <span className="text-muted-foreground absolute top-0 left-0 text-xs tabular-nums" aria-hidden>
          {hrs(top)} h
        </span>
        {points.map((p) => {
          const open = picked === p.key;
          return (
            <button
              key={p.key}
              type="button"
              role="listitem"
              data-print="keep"
              aria-label={`${p.label}: ${hrs(p.hours)} hours, ${p.covered} of ${p.requested} shifts covered`}
              onClick={() => setPicked(open ? null : p.key)}
              onBlur={() => setPicked(null)}
              className="group relative flex h-full max-w-20 min-w-0 flex-1 items-end"
            >
              <span className="w-full rounded-t-[3px] transition-opacity group-hover:opacity-80" style={{ height: `${p.hours ? Math.max((p.hours / top) * 100, 1.5) : 0}%`, background: CHART_MAIN }} />
              <span className={cn("bg-popover pointer-events-none absolute bottom-full left-1/2 z-sticky mb-1 -translate-x-1/2 rounded-control border px-2 py-1 text-xs whitespace-nowrap shadow-raised print:hidden", open ? "block" : "hidden group-hover:block group-focus-visible:block")}>
                <span className="block font-medium">{hrs(p.hours)} h</span>
                <span className="text-muted-foreground block">
                  {p.label} · {p.covered} of {p.requested} shifts
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="text-muted-foreground mt-1 flex justify-center gap-px text-xs sm:gap-inner" aria-hidden>
        {points.map((p, i) => (
          <span key={p.key} className="max-w-20 min-w-0 flex-1 overflow-visible text-center whitespace-nowrap tabular-nums">
            {i % labelEvery === 0 ? p.label.replace(/^Week of /, "") : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

function HoursOverTime({ d }: { d: ClientDashboard }) {
  // A single month reads best day by day (CLI5); long ranges by month.
  const [grain, setGrain] = useState<Grain>(() => (d.series.day.length <= 31 ? "day" : d.series.week.length > 26 ? "month" : "week"));
  const points = d.series[grain];
  return (
    <ChartCard
      id="hours-over-time"
      title="Scribe hours over time"
      description="Hours of scribe support your providers got, by day, week (starting Monday) or month."
      info="For each day, week or month: the scheduled hours of every shift a scribe covered."
      chart={!tooFewPoints(points.length)}
      table={() => ({ title: `Scribe hours by ${grain}`, columns: [GRAIN_LABELS[grain], "Scribe hours", "Shifts covered", "Shifts needed"], rows: points.map((p) => [p.label, p.hours, p.covered, p.requested]) })}
      actions={
        <ToggleGroup aria-label="Show hours by">
          {(Object.keys(GRAIN_LABELS) as Grain[]).map((g) => (
            <ToggleGroupItem key={g} pressed={grain === g} onClick={() => setGrain(g)}>
              {GRAIN_LABELS[g]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
    >
      {tooFewPoints(points.length) ? (
        <p className="text-sm">
          {points.map((p, i) => (
            <span key={p.key}>
              {i > 0 && " "}
              {p.label}: <span className="font-semibold tabular-nums">{hrs(p.hours)} scribe hours</span> ({p.covered} of {p.requested} shifts covered).
            </span>
          ))}
        </p>
      ) : (
        <Columns points={points} />
      )}
    </ChartCard>
  );
}

// ---- Who relies on scribes most --------------------------------------------------------------

function ProvidersCard({ d }: { d: ClientDashboard }) {
  const rows = d.byProvider;
  return (
    <ChartCard
      id="providers"
      title="Providers who rely on scribes most"
      description="Ranked by scribe hours in this range."
      info="Scribe hours per provider, with their share of all your scribe hours and how many of their shifts had a scribe."
      chart
      table={() => ({
        title: "Scribe hours by provider",
        columns: ["Provider", "Department", "Division", "Scribe hours", "Hours per week", "Shifts covered", "Shifts needed", "Coverage (%)", "Share of hours (%)"],
        rows: rows.map((r) => [r.name, r.department ?? "", r.division ?? "", r.hours, r.hoursPerWeek, r.covered, r.requested, pct(r.coverage), Math.round(r.share * 100)]),
      })}
    >
      <BarList label="Scribe hours per provider" unit="h" empty="No shifts in this range." rows={rows.map((r) => ({ id: r.id, name: r.name, value: r.hours, detail: `${Math.round(r.share * 100)}% of hours, ${r.covered} shifts` }))} />
    </ChartCard>
  );
}

function GroupCard({ id, title, description, info, rows, unitLabel }: { id: string; title: string; description: string; info: string; rows: ClientDashboard["byDivision"] | ClientDashboard["bySite"]; unitLabel: string }) {
  return (
    <ChartCard
      id={id}
      title={title}
      description={description}
      info={info}
      chart
      table={() => ({
        title,
        columns: [unitLabel, "Scribe hours", "Shifts covered", "Shifts needed", "Coverage (%)", "Share of hours (%)"],
        rows: rows.map((r) => [r.name, r.hours, r.covered, r.requested, pct(r.coverage), Math.round(r.share * 100)]),
      })}
    >
      <BarList label={title} unit="h" limit={8} empty="No shifts in this range." rows={rows.map((r) => ({ id: r.id, name: r.name, value: r.hours, colorKey: r.id, detail: `${Math.round(r.share * 100)}% of hours` }))} />
    </ChartCard>
  );
}

function WeekdaysCard({ d }: { d: ClientDashboard }) {
  return (
    <ChartCard
      id="weekdays"
      title="Busiest days of the week"
      description="Average scribe hours on each weekday."
      info="Scribe hours on that weekday divided by how many of that weekday fall in the range."
      chart
      table={() => ({ title: "Average scribe hours by weekday", columns: ["Weekday", "Average scribe hours", "Shifts covered"], rows: d.byWeekday.map((w) => [w.label, w.avgHours, w.covered]) })}
    >
      <BarList keepOrder label="Average scribe hours by weekday" unit="h" empty="No shifts in this range." rows={d.byWeekday.map((w) => ({ id: String(w.weekday), name: w.label, value: w.avgHours }))} />
    </ChartCard>
  );
}

// ---- Monthly summary (business reviews) ------------------------------------------------------

export function monthlyTable(d: ClientDashboard): ExportTable {
  return {
    title: `${d.client.name} scribe summary ${d.range.from} to ${d.range.to}`,
    columns: ["Month", "Scribe hours", "Shifts covered", "Shifts needed", "Coverage (%)", "On-time starts (%)", "Providers supported"],
    rows: [
      ...d.months.map((m) => [m.label, m.hours, m.covered, m.requested, pct(m.coverage), pct(m.onTimeRate), m.providers]),
      ["Total", d.totals.hours, d.totals.covered, d.totals.requested, pct(d.totals.coverage), pct(d.totals.onTimeRate), d.totals.providers],
    ],
  };
}

/** The monthly summary and provider list as one CSV, for business reviews. */
function downloadSummary(d: ClientDashboard) {
  const providers: ExportTable = {
    title: "Providers",
    columns: ["Provider", "Department", "Division", "Scribe hours", "Shifts covered", "Coverage (%)"],
    rows: d.byProvider.map((r) => [r.name, r.department ?? "", r.division ?? "", r.hours, r.covered, pct(r.coverage)]),
  };
  const csv = `${toCsv(monthlyTable(d))}\r\n\r\n${toCsv(providers)}`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${d.client.name.replace(/[^\w -]+/g, "").trim() || "client"} scribe summary ${d.range.from} to ${d.range.to}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function MonthlySummary({ d }: { d: ClientDashboard }) {
  const t = monthlyTable(d);
  return (
    <ChartCard id="monthly-summary" title="Monthly summary" description="Month by month, ready for your business review." info="The same numbers as above, one row per month. Download it as a spreadsheet or print it as a PDF." flush table={() => t}>
      <Table scrollLabel="Monthly summary table">
        <TableHeader>
          <TableRow>
            {t.columns.map((c, i) => (
              <TableHead key={c} className={cn(i === 0 ? "pl-5" : "text-right", i === t.columns.length - 1 && "pr-5")}>
                {c.replace(" (%)", "")}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {t.rows.map((row, i) => (
            <TableRow key={i} className={cn(i === t.rows.length - 1 && "font-semibold")}>
              {row.map((v, j) => (
                <TableCell key={j} className={cn(j === 0 ? "pl-5" : "text-right", j === row.length - 1 && "pr-5")}>
                  {j === 0 ? String(v) : <Num value={typeof v === "number" ? v.toLocaleString() : (v as null)} unit={(j === 4 || j === 5) && v !== null ? "%" : undefined} />}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </ChartCard>
  );
}

// ---- The page -------------------------------------------------------------------------------

export function ClientDashboardView({ clientId, preview }: { clientId?: string; preview?: boolean }) {
  const companyName = useMe().company?.name ?? "Roster";
  const [preset, setPreset] = useState<ClientRangePreset>("last_3_months");
  const [custom, setCustom] = useState<{ from: string; to: string }>({ from: "", to: "" });
  const months = recentMonths(todayLocal());
  const [month, setMonth] = useState(months[1]!);
  const q = useClientDashboard({ clientId, preset, ...custom, month });
  // EVE4: managers previewing a Client's dashboard get it in Recent and can pin it.
  useRememberRecord(preview && q.data ? { kind: "client", id: q.data.client.id, title: q.data.client.name, to: `/clients/${q.data.client.id}/dashboard` } : null);
  const d = q.data;
  const notFound = q.error instanceof ApiError && q.error.status === 404;

  return (
    <div className="space-y-4" data-testid="client-dashboard">
      <PageHeader
        title={d ? (preview ? `${d.client.name} dashboard` : `Scribe support for ${d.client.name}`) : "Scribe support"}
        description={
          preview
            ? "What this client sees when they sign in: metrics only, no scribe names, pay or attendance details."
            : "How much scribe time your providers get, who relies on it most, and how reliably shifts are covered."
        }
        actions={
          <div className="flex flex-wrap gap-inner print:hidden">
            <Button variant="outline" disabled={!d} onClick={() => d && downloadSummary(d)}>
              <Download /> Download summary
            </Button>
            <Button variant="outline" disabled={!d} onClick={() => window.print()} title="Opens print: choose Save as PDF">
              <Printer /> Download PDF
            </Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-end gap-stack print:hidden">
        <label className="grid gap-1 text-sm font-medium">
          Dates
          <NativeSelect value={preset} onChange={(e) => setPreset(e.target.value as ClientRangePreset)} aria-label="Dates">
            {CLIENT_RANGE_PRESETS.map((p) => (
              <NativeSelectOption key={p} value={p}>
                {CLIENT_RANGE_LABELS[p]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </label>
        {preset === "month" && (
          <label className="grid gap-1 text-sm font-medium">
            Month
            <NativeSelect value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
              {months.map((m) => (
                <NativeSelectOption key={m} value={m}>
                  {monthLabel(m)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
        )}
        {preset === "custom" && (
          <>
            <label className="grid gap-1 text-sm font-medium">
              From
              <DateField aria-label="From" shortcuts={false} value={custom.from} onValueChange={(v) => setCustom((c) => ({ ...c, from: v }))} />
            </label>
            <label className="grid gap-1 text-sm font-medium">
              To
              <DateField aria-label="To" shortcuts={false} value={custom.to} onValueChange={(v) => setCustom((c) => ({ ...c, to: v }))} />
            </label>
          </>
        )}
        {d && (
          <p className="text-muted-foreground pb-2 text-sm">
            {formatDateRange(d.range.from, d.range.to)}, compared with {formatDateRange(d.previousRange.from, d.previousRange.to)}
          </p>
        )}
      </div>
      {/* CLI5: the printed (PDF) report's own heading. */}
      {d && (
        <div className="hidden border-b pb-2 print:block" data-testid="print-heading">
          <p className="text-lg font-semibold">
            Scribe support report: {d.client.name}, {preset === "month" ? monthLabel(month) : formatDateRange(d.range.from, d.range.to)}
          </p>
          <p className="text-sm">
            {formatDateRange(d.range.from, d.range.to)}, compared with {formatDateRange(d.previousRange.from, d.previousRange.to)} · generated {formatDate(d.generatedOn, "dayYear")} · prepared by {companyName}
          </p>
        </div>
      )}

      {q.isError && !notFound && <QueryError className="rounded-card border" message="Couldn't load the metrics." onRetry={() => q.refetch()} />}
      {notFound && <p className="rounded-card border p-5 text-sm">This dashboard isn't available. Ask your {companyName} contact to check your access.</p>}

      {!d && !q.isError ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-stack lg:grid-cols-4">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-64" />
        </div>
      ) : d ? (
        <div className={cn("space-y-4 transition-opacity", q.isFetching && q.isPlaceholderData && "opacity-60")}>
          <Tiles t={d.totals} p={d.previous} />
          <HoursOverTime key={`${d.range.from}-${d.range.to}`} d={d} />
          <div className="grid gap-4 lg:grid-cols-2">
            <ProvidersCard d={d} />
            <GroupCard id="divisions" title="Divisions" description="Scribe hours by division." info="Each provider's division. Providers not in a division are grouped as No division." rows={d.byDivision} unitLabel="Division" />
            <GroupCard id="departments" title="Departments" description="Scribe hours by specialty." info="The specialty on each provider's profile. Providers without one are grouped as Not set." rows={d.byDepartment} unitLabel="Department" />
            <GroupCard id="sites" title="Locations" description="Scribe hours at each of your sites." info="Where each covered shift was worked." rows={d.bySite} unitLabel="Location" />
          </div>
          <WeekdaysCard d={d} />
          <MonthlySummary d={d} />
        </div>
      ) : null}
    </div>
  );
}
