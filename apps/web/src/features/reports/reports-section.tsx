/**
 * Metrics > more reports (workstream 8, flag "reports"): Division comparison (MET2), coverage per
 * Provider (MET6), call-out patterns (MET7), overtime and incentive spend (MET8), headcount and
 * turnover (MET9) and hours saved (MET5). Same visual language as the dashboard above: one hue,
 * values in text, tables for screen readers.
 */
import { useFlag } from "@/lib/flags";
import { Copy } from "lucide-react";
import { WEEKDAY_NAMES, type CountRow, type ReportsSummary, type RoiSummary } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/components/toast";
import { useReports, useRoi } from "./api";

const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}%`);
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const monthLabel = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return new Date(y!, mo! - 1, 1).toLocaleDateString(undefined, { month: "short", year: "numeric" });
};

export function ReportsSection({ range }: { range: { from: string; to: string } }) {
  const q = useReports(range);
  const r = q.data;
  return (
    <section className="space-y-4" aria-labelledby="more-reports">
      <h2 id="more-reports" className="text-title-card font-semibold">
        Reports
      </h2>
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

function DivisionsCard({ r }: { r: ReportsSummary | undefined }) {
  // Late and no-show columns appear once clock-in (attendance) is on or anything was marked.
  const attendance = useFlag("attendance") || !!r?.divisions.some((d) => d.late || d.noShows);
  return (
    <Card className="pb-0">
      <CardHeader>
        <CardTitle>Divisions side by side</CardTitle>
        <CardDescription>Fill rate, call-outs{attendance ? ", lateness" : ""} and overtime for each Division in this range.</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {!r ? (
          <Skeleton className="mx-5 mb-5 h-24" />
        ) : r.divisions.length === 0 ? (
          <p className="px-5 pb-5 text-sm">No Divisions yet. Add them in Settings &gt; Team.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Division</TableHead>
                <TableHead className="text-right">Fill rate</TableHead>
                <TableHead className="text-right">Shifts</TableHead>
                <TableHead className="text-right">Call-outs</TableHead>
                <TableHead className="text-right" title="Call-outs per 100 covered shifts">Per 100</TableHead>
                {attendance && <TableHead className="text-right">Late</TableHead>}
                {attendance && <TableHead className="text-right">No-shows</TableHead>}
                <TableHead className="text-right">Overtime</TableHead>
                <TableHead className="pr-5 text-right">Incentives</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {r.divisions.map((d) => (
                <TableRow key={d.id || "none"}>
                  <TableCell className="pl-5 font-medium">{d.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(d.fillRate)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {d.assigned}/{d.total}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{d.callOuts}</TableCell>
                  <TableCell className="text-right tabular-nums">{d.callOutRate ?? "—"}</TableCell>
                  {attendance && <TableCell className="text-right tabular-nums">{d.late}</TableCell>}
                  {attendance && <TableCell className="text-right tabular-nums">{d.noShows}</TableCell>}
                  <TableCell className="text-right tabular-nums">{d.overtimeHours}&nbsp;h</TableCell>
                  <TableCell className="pr-5 text-right tabular-nums">{dollars(d.incentiveCents)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function Meter({ value }: { value: number }) {
  return (
    <div className="bg-muted h-2 rounded-pill" aria-hidden>
      <div className="bg-primary h-2 rounded-pill" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
    </div>
  );
}

function ProvidersCard({ r }: { r: ReportsSummary | undefined }) {
  const rows = r?.providers ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Coverage per provider</CardTitle>
        <CardDescription>Share of each provider's clinics that had a scribe, lowest first.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-stack">
        {!r ? (
          <Skeleton className="h-24" />
        ) : rows.length === 0 ? (
          <p className="text-sm">No shifts in this range.</p>
        ) : (
          <ul className="grid gap-stack">
            {rows.slice(0, 15).map((p) => (
              <li key={p.id} className="grid grid-cols-[minmax(0,11rem)_1fr_auto] items-center gap-stack text-sm">
                <span className="truncate" title={p.division ? `${p.name} · ${p.division}` : p.name}>
                  {p.name}
                </span>
                <Meter value={p.rate ?? 0} />
                <span className="text-muted-foreground w-24 text-right tabular-nums">
                  {pct(p.rate)} <span className="text-xs">({p.assigned}/{p.total})</span>
                </span>
              </li>
            ))}
          </ul>
        )}
        {rows.length > 15 && <p className="text-muted-foreground text-xs">And {rows.length - 15} more providers, all better covered.</p>}
      </CardContent>
    </Card>
  );
}

function TopList({ title, rows, unit }: { title: string; rows: CountRow[]; unit: string }) {
  return (
    <div className="grid gap-inner">
      <div className="text-sm font-medium">{title}</div>
      {rows.length === 0 ? (
        <p className="text-sm">None.</p>
      ) : (
        <ul className="text-sm">
          {rows.slice(0, 5).map((x) => (
            <li key={x.id} className="flex justify-between gap-stack">
              <span className="truncate">{x.name}</span>
              <span className="text-muted-foreground tabular-nums">
                {x.count} of {x.shifts} {unit} ({pct(x.rate)})
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CallOutsCard({ r }: { r: ReportsSummary | undefined }) {
  const max = Math.max(1, ...(r?.callOuts.byWeekday ?? []));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Call-out patterns</CardTitle>
        <CardDescription>{r ? `${r.callOuts.total} call-outs in this range, by weekday, scribe and site.` : "By weekday, scribe and site."}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-group">
        {!r ? (
          <Skeleton className="h-24" />
        ) : (
          <>
            <ul className="grid gap-inner" aria-label="Call-outs by weekday">
              {r.callOuts.byWeekday.map((n, i) => (
                <li key={i} className="grid grid-cols-[6rem_1fr_2rem] items-center gap-stack text-sm">
                  <span>{WEEKDAY_NAMES[i]}</span>
                  <Meter value={n / max} />
                  <span className="text-muted-foreground text-right tabular-nums">{n}</span>
                </li>
              ))}
            </ul>
            <div className="grid gap-group sm:grid-cols-2">
              <TopList title="Most call-outs: scribes" rows={r.callOuts.byScribe} unit="shifts" />
              <TopList title="Most call-outs: sites" rows={r.callOuts.bySite} unit="shifts" />
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SpendCard({ r }: { r: ReportsSummary | undefined }) {
  return (
    <Card className="pb-0">
      <CardHeader>
        <CardTitle>Overtime and incentive spend</CardTitle>
        <CardDescription>{r ? `Hours scheduled past the ${r.weeklyHoursLimit}\u00a0h weekly limit, and Shift Incentives on covered shifts.` : "By month."}</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {!r ? (
          <Skeleton className="mx-5 mb-5 h-20" />
        ) : (
          <Table>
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
                  <TableCell className="text-right tabular-nums">{m.overtimeHours}&nbsp;h</TableCell>
                  <TableCell className="text-right tabular-nums">{dollars(m.incentiveCents)}</TableCell>
                  <TableCell className="pr-5 text-right tabular-nums">{m.incentiveShifts}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function HeadcountCard({ r }: { r: ReportsSummary | undefined }) {
  return (
    <Card className="pb-0">
      <CardHeader>
        <CardTitle>Headcount and turnover</CardTitle>
        <CardDescription>Active scribes at each month's end, with hires and departures (Last Day Available).</CardDescription>
      </CardHeader>
      <CardContent className="px-0">
        {!r ? (
          <Skeleton className="mx-5 mb-5 h-20" />
        ) : (
          <Table>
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
                  <TableCell className="text-right tabular-nums">{m.active}</TableCell>
                  <TableCell className="text-right tabular-nums">{m.hires}</TableCell>
                  <TableCell className="pr-5 text-right tabular-nums">{m.departures}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

/** Text to paste into an email or a pitch. */
export function roiText(roi: RoiSummary): string {
  if (!roi.since) return "Roster hasn't automated anything yet.";
  const last = roi.months.at(-1);
  return [
    `Since ${roi.since}, Roster's automation saved about ${roi.totalHours} hours of admin work (${roi.perWeek}\u00a0h a week on average) that would otherwise be done by hand in Humanity, email and WhatsApp.`,
    last ? `Last month counted: ${last.hours}\u00a0h over ${last.actions} automated actions.` : "",
    "Estimate: each automated email, reminder, announcement or approved suggestion counts the minutes it takes by hand.",
  ]
    .filter(Boolean)
    .join(" ");
}

function RoiCard() {
  const q = useRoi();
  const toast = useToast();
  const roi = q.data;
  const max = Math.max(1, ...(roi?.months ?? []).map((m) => m.hours));
  return (
    <Card>
      <CardHeader className="grid-cols-[1fr_auto] gap-stack">
        <div className="grid gap-inner">
          <CardTitle>Hours saved versus Humanity</CardTitle>
          <CardDescription>Admin time Roster's automation saved since the start. Estimates, from the minutes each task takes by hand.</CardDescription>
        </div>
        {roi && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigator.clipboard.writeText(roiText(roi)).then(() => toast("Summary copied"))}
          >
            <Copy /> Copy summary
          </Button>
        )}
      </CardHeader>
      <CardContent className="grid gap-group">
        {!roi ? (
          <Skeleton className="h-20" />
        ) : (
          <>
            <div className="flex flex-wrap gap-8">
              <div>
                <div className="text-muted-foreground text-sm">Total saved</div>
                <div className="text-3xl leading-tight font-semibold tabular-nums">{roi.totalHours}&nbsp;h</div>
              </div>
              <div>
                <div className="text-muted-foreground text-sm">Per week</div>
                <div className="text-3xl leading-tight font-semibold tabular-nums">{roi.perWeek}&nbsp;h</div>
              </div>
              <div>
                <div className="text-muted-foreground text-sm">Counting since</div>
                <div className="text-3xl leading-tight font-semibold tabular-nums">{roi.since ?? "—"}</div>
              </div>
            </div>
            {roi.months.length > 0 && (
              <ul className="grid gap-inner" aria-label="Hours saved by month">
                {roi.months.slice(-12).map((m) => (
                  <li key={m.month} className="grid grid-cols-[6rem_1fr_auto] items-center gap-stack text-sm">
                    <span>{monthLabel(m.month)}</span>
                    <Meter value={m.hours / max} />
                    <span className="text-muted-foreground w-28 text-right tabular-nums">
                      {m.hours}&nbsp;h · {m.actions}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
