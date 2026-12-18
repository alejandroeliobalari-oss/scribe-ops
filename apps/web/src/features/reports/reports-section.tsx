/**
 * Metrics report cards (workstream 8): Division comparison (MET2), coverage per Provider (MET6),
 * call-out patterns (MET7), overtime and incentive spend (MET8), headcount and turnover (MET9) and
 * hours saved (MET5). UI round 3: each card is a ChartCard with its own Export and info tip, bars
 * use the data palette, zeros are quiet. Metrics places them on its tabs.
 */
import { useFlag } from "@/lib/flags";
import { Copy } from "lucide-react";
import { WEEKDAY_NAMES, type CountRow, type ReportsSummary, type RoiSummary } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/components/toast";
import { useReports, useRoi } from "./api";
import { BarList, ChartCard, InfoTip, Num, seriesColor } from "./chart-kit";

const pct = (n: number | null) => (n === null ? null : `${Math.round(n * 100)}%`);
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const monthLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(y!, mo! - 1, 1).toLocaleDateString("en-US", { month: "short", year: "numeric" });
};

type Range = { from: string; to: string };

/** All report cards in one block (kept for pages that still want them together). */
export function ReportsSection({ range }: { range: Range }) {
  const r = useReports(range).data;
  return (
    <section className="space-y-4" aria-label="Reports">
      <DivisionsCard r={r} />
      <div className="grid items-start gap-group lg:grid-cols-2">
        <ProvidersCard r={r} />
        <CallOutsCard r={r} />
      </div>
      <div className="grid items-start gap-group lg:grid-cols-2">
        <SpendCard r={r} />
        <HeadcountCard r={r} />
      </div>
      <RoiCard />
    </section>
  );
}

export function DivisionsCard({ r }: { r: ReportsSummary | undefined }) {
  // Late and no-show columns appear once clock-in (attendance) is on or anything was marked.
  const attendance = useFlag("attendance") || !!r?.divisions.some((d) => d.late || d.noShows);
  const columns = ["Division", "Fill rate", "Covered", "Shifts", "Call-outs", "Call-outs per 100", ...(attendance ? ["Late", "No-shows"] : []), "Overtime hours", "Incentives"];
  return (
    <ChartCard
      title="Divisions side by side"
      description={`Fill rate, call-outs${attendance ? ", lateness" : ""} and overtime for each division in this range.`}
      info="Fill rate is covered shifts out of all shifts that weren't cancelled. Call-outs per 100 counts call-outs for every 100 covered shifts. Overtime is hours scheduled past each scribe's weekly limit."
      flush
      table={
        r &&
        (() => ({
          title: "Divisions side by side",
          columns,
          rows: r.divisions.map((d) => [d.name, pct(d.fillRate), d.assigned, d.total, d.callOuts, d.callOutRate, ...(attendance ? [d.late, d.noShows] : []), d.overtimeHours, d.incentiveCents / 100]),
        }))
      }
    >
      {!r ? (
        <Skeleton className="mx-5 mb-5 h-24" />
      ) : r.divisions.length === 0 ? (
        <p className="px-5 pb-5 text-sm">No divisions yet. Add them in Settings, under Team.</p>
      ) : (
        <Table scrollLabel="Divisions side by side table">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Division</TableHead>
              <TableHead className="text-right">Fill rate</TableHead>
              <TableHead className="text-right">Shifts covered</TableHead>
              <TableHead className="text-right">Call-outs</TableHead>
              <TableHead className="text-right">
                <span className="inline-flex items-center gap-1">
                  Per 100 <InfoTip>Call-outs for every 100 covered shifts.</InfoTip>
                </span>
              </TableHead>
              {attendance && <TableHead className="text-right">Late</TableHead>}
              {attendance && <TableHead className="text-right">No-shows</TableHead>}
              <TableHead className="text-right">Overtime</TableHead>
              <TableHead className="pr-5 text-right">Incentives</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.divisions.map((d) => (
              <TableRow key={d.id || "none"}>
                <TableCell className="pl-5 font-medium">
                  <span className="inline-flex items-center gap-stack">
                    <span className="size-2.5 shrink-0 rounded-full" style={{ background: seriesColor(d.id || "none") }} aria-hidden />
                    {d.name}
                  </span>
                </TableCell>
                <TableCell className="text-right">
                  <Num value={pct(d.fillRate)} />
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {d.assigned} of {d.total}
                </TableCell>
                <TableCell className="text-right">
                  <Num value={d.callOuts} />
                </TableCell>
                <TableCell className="text-right">
                  <Num value={d.callOutRate} />
                </TableCell>
                {attendance && (
                  <TableCell className="text-right">
                    <Num value={d.late} />
                  </TableCell>
                )}
                {attendance && (
                  <TableCell className="text-right">
                    <Num value={d.noShows} />
                  </TableCell>
                )}
                <TableCell className="text-right">
                  <Num value={d.overtimeHours} unit={d.overtimeHours ? "h" : undefined} />
                </TableCell>
                <TableCell className="pr-5 text-right">
                  <Num value={d.incentiveCents ? dollars(d.incentiveCents) : 0} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ChartCard>
  );
}

export function ProvidersCard({ r }: { r: ReportsSummary | undefined }) {
  const rows = r?.providers ?? [];
  return (
    <ChartCard
      title="Coverage per provider"
      description="Share of each provider's clinics that had a scribe, lowest first."
      info="Covered shifts out of all shifts for the provider in this range. Cancelled shifts don't count."
      chart
      table={r && (() => ({ title: "Coverage per provider", columns: ["Provider", "Division", "Coverage", "Covered", "Shifts"], rows: rows.map((p) => [p.name, p.division ?? "", pct(p.rate), p.assigned, p.total]) }))}
    >
      {!r ? (
        <Skeleton className="h-24" />
      ) : (
        <ProviderBars rows={rows} />
      )}
    </ChartCard>
  );
}

function ProviderBars({ rows }: { rows: ReportsSummary["providers"] }) {
  // Lowest coverage first is the point of this card, so the list is sorted ascending here.
  const sorted = [...rows].sort((a, b) => (a.rate ?? 0) - (b.rate ?? 0));
  if (!sorted.length) return <p className="text-sm">No shifts in this range.</p>;
  return (
    <ol aria-label="Coverage per provider, lowest first" className="grid gap-stack">
      {sorted.slice(0, 10).map((p) => (
        <li key={p.id} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-stack text-sm">
          <span className="truncate" title={p.division ? `${p.name} · ${p.division}` : p.name}>
            {p.name}
          </span>
          <span className="bg-muted relative h-2.5 rounded-pill" aria-hidden>
            <span className="absolute inset-y-0 left-0 rounded-pill" style={{ width: `${Math.max(0, Math.min(1, p.rate ?? 0)) * 100}%`, background: seriesColor(p.division ?? "none") }} />
          </span>
          <span className="w-24 text-right tabular-nums">
            <Num value={pct(p.rate)} />{" "}
            <span className="text-muted-foreground text-xs">
              {p.assigned} of {p.total}
            </span>
          </span>
        </li>
      ))}
      {sorted.length > 10 && <li className="text-muted-foreground text-xs">And {sorted.length - 10} more providers, all better covered. Export to see them all.</li>}
    </ol>
  );
}

function TopList({ title, rows, unit }: { title: string; rows: CountRow[]; unit: string }) {
  return (
    <div className="grid gap-inner">
      <h3 className="text-sm font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">None in this range.</p>
      ) : (
        <ul className="text-sm">
          {rows.slice(0, 5).map((x) => (
            <li key={x.id} className="flex justify-between gap-stack">
              <span className="truncate">{x.name}</span>
              <span className="text-muted-foreground tabular-nums">
                {x.count} of {x.shifts} {unit} ({pct(x.rate) ?? "–"})
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function CallOutsCard({ r }: { r: ReportsSummary | undefined }) {
  return (
    <ChartCard
      title="Call-out patterns"
      description={r ? `${r.callOuts.total} call-outs in this range, by weekday, scribe and site.` : "By weekday, scribe and site."}
      info="A call-out is a scribe saying they can't work a shift they were assigned, on the day or the day before."
      chart
      table={
        r &&
        (() => ({
          title: "Call-out patterns",
          columns: ["Group", "Name", "Call-outs", "Shifts"],
          rows: [
            ...r.callOuts.byWeekday.map((n, i) => ["Weekday", WEEKDAY_NAMES[i]!, n, null]),
            ...r.callOuts.byScribe.map((x) => ["Scribe", x.name, x.count, x.shifts]),
            ...r.callOuts.bySite.map((x) => ["Site", x.name, x.count, x.shifts]),
          ],
        }))
      }
    >
      {!r ? (
        <Skeleton className="h-24" />
      ) : r.callOuts.total === 0 ? (
        <p className="text-sm">No call-outs in this range.</p>
      ) : (
        <div className="grid gap-group">
          <BarList label="Call-outs by weekday" unit="" rows={r.callOuts.byWeekday.map((n, i) => ({ id: String(i), name: WEEKDAY_NAMES[i]!, value: n }))} limit={7} keepOrder empty="No call-outs." />
          <div className="grid gap-group sm:grid-cols-2">
            <TopList title="Most call-outs: scribes" rows={r.callOuts.byScribe} unit="shifts" />
            <TopList title="Most call-outs: sites" rows={r.callOuts.bySite} unit="shifts" />
          </div>
        </div>
      )}
    </ChartCard>
  );
}

export function SpendCard({ r }: { r: ReportsSummary | undefined }) {
  return (
    <ChartCard
      title="Overtime and incentive spend"
      description={r ? `Hours scheduled past the ${r.weeklyHoursLimit}-hour weekly limit, and shift incentives on covered shifts, by month.` : "By month."}
      info="Overtime counts scheduled hours past each scribe's weekly limit. Incentives add up the bonus on every covered shift that had one."
      flush
      table={r && (() => ({ title: "Overtime and incentive spend", columns: ["Month", "Overtime hours", "Incentives ($)", "Incentive shifts"], rows: r.spend.map((m) => [monthLabel(m.month), m.overtimeHours, m.incentiveCents / 100, m.incentiveShifts]) }))}
    >
      {!r ? (
        <Skeleton className="mx-5 mb-5 h-20" />
      ) : (
        <Table scrollLabel="Overtime and incentive spend table">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Month</TableHead>
              <TableHead className="text-right">Overtime</TableHead>
              <TableHead className="text-right">Incentives</TableHead>
              <TableHead className="pr-5 text-right">Incentive shifts</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.spend.map((m) => (
              <TableRow key={m.month}>
                <TableCell className="pl-5">{monthLabel(m.month)}</TableCell>
                <TableCell className="text-right">
                  <Num value={m.overtimeHours} unit={m.overtimeHours ? "h" : undefined} />
                </TableCell>
                <TableCell className="text-right">
                  <Num value={m.incentiveCents ? dollars(m.incentiveCents) : 0} />
                </TableCell>
                <TableCell className="pr-5 text-right">
                  <Num value={m.incentiveShifts} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ChartCard>
  );
}

export function HeadcountCard({ r }: { r: ReportsSummary | undefined }) {
  return (
    <ChartCard
      title="Headcount and turnover"
      description="Active scribes at each month's end, with hires and departures."
      info="Active means not departed on the month's last day. Left counts scribes whose last day available fell in the month."
      flush
      table={r && (() => ({ title: "Headcount and turnover", columns: ["Month", "Active", "Hired", "Left"], rows: r.headcount.map((m) => [monthLabel(m.month), m.active, m.hires, m.departures]) }))}
    >
      {!r ? (
        <Skeleton className="mx-5 mb-5 h-20" />
      ) : (
        <Table scrollLabel="Headcount and turnover table">
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Month</TableHead>
              <TableHead className="text-right">Active</TableHead>
              <TableHead className="text-right">Hired</TableHead>
              <TableHead className="pr-5 text-right">Left</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.headcount.map((m) => (
              <TableRow key={m.month}>
                <TableCell className="pl-5">{monthLabel(m.month)}</TableCell>
                <TableCell className="text-right">
                  <Num value={m.active} />
                </TableCell>
                <TableCell className="text-right">
                  <Num value={m.hires} />
                </TableCell>
                <TableCell className="pr-5 text-right">
                  <Num value={m.departures} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </ChartCard>
  );
}

/** Text to paste into an email or a pitch. */
export function roiText(roi: RoiSummary): string {
  if (!roi.since) return "Roster hasn't automated anything yet.";
  const last = roi.months.at(-1);
  return [
    `Since ${roi.since}, Roster's automation saved about ${roi.totalHours} hours of admin work (${roi.perWeek}\u00a0hours a week on average) that would otherwise be done by hand in Humanity, email and WhatsApp.`,
    last ? `Last month: ${last.hours}\u00a0hours saved over ${last.actions} automated actions.` : "",
    "Estimate: each automated email, reminder, announcement or approved suggestion counts the minutes it takes by hand.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function RoiCard() {
  const q = useRoi();
  const toast = useToast();
  const roi = q.data;
  return (
    <ChartCard
      title="Hours saved versus Humanity"
      description="Admin time Roster's automation saved since the start."
      info="Estimates: each automated email, reminder, announcement or approved suggestion counts the minutes the same task takes by hand."
      chart
      table={roi && (() => ({ title: "Hours saved by month", columns: ["Month", "Hours saved", "Automated actions"], rows: roi.months.map((m) => [monthLabel(m.month), m.hours, m.actions]) }))}
      actions={
        roi && (
          <Button variant="outline" size="sm" onClick={() => navigator.clipboard.writeText(roiText(roi)).then(() => toast("Summary copied."))}>
            <Copy /> Copy summary
          </Button>
        )
      }
    >
      {!roi ? (
        <Skeleton className="h-20" />
      ) : (
        <div className="grid gap-group">
          <StatGrid>
            <Stat label="Total saved" value={roi.totalHours} unit="h" />
            <Stat label="Per week" value={roi.perWeek} unit="h" />
            <Stat label="Counting since" value={roi.since ?? "–"} />
          </StatGrid>
          {roi.months.length > 0 && (
            <BarList
              label="Hours saved by month"
              unit="h"
              limit={12}
              keepOrder
              rows={roi.months.slice(-12).map((m) => ({ id: m.month, name: monthLabel(m.month), value: m.hours, detail: `${m.actions} actions` }))}
              empty="Nothing automated yet."
            />
          )}
        </div>
      )}
    </ChartCard>
  );
}
