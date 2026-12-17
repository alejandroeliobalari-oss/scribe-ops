/**
 * Coverage forecast (MET3) and unfilled-risk list (AI6), workstream 8, flag "coverage_forecast".
 * Shown on Metrics and on the Coverage page.
 */
import type { UnfilledRisk } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate, formatDateTime } from "@/features/directory/shared";
import { useForecast, useUnfilledRisk } from "./api";

export function ForecastCard() {
  const q = useForecast();
  const f = q.data;
  return (
    <Card className="pb-0">
      <CardHeader>
        <CardTitle>Coverage forecast</CardTitle>
        <CardDescription>Expected gaps for the next 8 weeks: open shifts, shifts of scribes leaving before them, and shifts on approved time off.</CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto px-0">
        {!f ? (
          <Skeleton className="mx-5 mb-5 h-24" />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Week of</TableHead>
                  <TableHead className="text-right">Shifts</TableHead>
                  <TableHead className="text-right">Open now</TableHead>
                  <TableHead className="text-right">Departures</TableHead>
                  <TableHead className="text-right">Time off</TableHead>
                  <TableHead className="pr-5 text-right">Expected gaps</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {f.weeks.map((w) => (
                  <TableRow key={w.weekStart}>
                    <TableCell className="pl-5">{formatDate(w.weekStart)}</TableCell>
                    <TableCell className="text-right tabular-nums">{w.shifts}</TableCell>
                    <TableCell className="text-right tabular-nums">{w.open}</TableCell>
                    <TableCell className="text-right tabular-nums">{w.departing}</TableCell>
                    <TableCell className="text-right tabular-nums">{w.timeOff}</TableCell>
                    <TableCell className="pr-5 text-right font-medium tabular-nums">{w.expectedGaps}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {f.departures.length > 0 && (
              <p className="text-muted-foreground border-t px-5 py-2 text-xs">
                Leaving with shifts still assigned after their last day:{" "}
                {f.departures.map((d) => `${d.scribe.name} (${formatDate(d.lastDayAvailable)}, ${d.shiftsAfter})`).join(", ")}.
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

const LEVEL: Record<UnfilledRisk["level"], { label: string; variant: "destructive" | "warning" | "secondary" }> = {
  high: { label: "High risk", variant: "destructive" },
  medium: { label: "Medium", variant: "warning" },
  low: { label: "Low", variant: "secondary" },
};

export function UnfilledRiskCard({ limit = 10 }: { limit?: number }) {
  const q = useUnfilledRisk();
  const rows = (q.data ?? []).filter((r) => r.level !== "low");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Likely to go unfilled</CardTitle>
        <CardDescription>Open shifts in the next 3 weeks that rarely fill, judged from how similar shifts went in the last 6 months.</CardDescription>
      </CardHeader>
      <CardContent>
        {!q.data ? (
          <Skeleton className="h-16" />
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">No open shift looks at risk.</p>
        ) : (
          <ul className="divide-y">
            {rows.slice(0, limit).map((r) => (
              <li key={r.shiftId} className="grid gap-1 py-2 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant={LEVEL[r.level].variant}>{LEVEL[r.level].label}</Badge>
                  <span className="font-medium">{formatDateTime(r.startsAt)}</span>
                  <span>
                    {r.provider.name} · {r.site.name}
                  </span>
                  <span className="text-muted-foreground tabular-nums">{Math.round(r.risk * 100)}% chance unfilled</span>
                </div>
                <p className="text-muted-foreground text-xs">{r.reasons.join(". ")}.</p>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
