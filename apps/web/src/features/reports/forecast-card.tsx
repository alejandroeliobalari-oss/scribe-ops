/**
 * Coverage forecast (MET3) and unfilled-risk list (AI6), workstream 8, flag "coverage_forecast".
 * Shown on Metrics and on the Coverage page.
 */
import type { UnfilledRisk } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { formatDate, formatDateTime } from "@/features/directory/shared";
import { useForecast, useUnfilledRisk } from "./api";
import { ChartCard } from "./chart-kit";

export function ForecastCard() {
  const q = useForecast();
  const f = q.data;
  const busy = f?.weeks.filter((w) => w.expectedGaps > 0) ?? [];
  return (
    <ChartCard
      title="Coverage forecast"
      description="Expected gaps for the next 8 weeks."
      info="Expected gaps add up shifts that are open now, shifts of scribes leaving before them, and shifts on approved time off."
      chart
      table={
        f &&
        (() => ({
          title: "Coverage forecast",
          columns: ["Week of", "Shifts", "Open now", "Departures", "Time off", "Expected gaps"],
          rows: f.weeks.map((w) => [formatDate(w.weekStart), w.shifts, w.open, w.departing, w.timeOff, w.expectedGaps]),
        }))
      }
    >
      {!f ? (
        <Skeleton className="h-24" />
      ) : (
        <div className="grid gap-stack">
          {/* DAT4: an 8-week strip; quiet weeks stay quiet, weeks with gaps are called out. */}
          <ol aria-label="Expected gaps by week" className="grid grid-cols-4 gap-inner sm:grid-cols-8">
            {f.weeks.map((w) => (
              <li
                key={w.weekStart}
                className={cn("rounded-control grid gap-0.5 border px-2 py-1.5 text-center", w.expectedGaps > 0 ? "border-status-open-foreground/40 bg-status-open" : "text-muted-foreground")}
                title={w.expectedGaps ? `${w.open} open now, ${w.departing} departures, ${w.timeOff} time off` : undefined}
              >
                {/* Month and day only: a year would wrap the label onto three lines. The list below has full dates. */}
                <span className="text-xs whitespace-nowrap">{weekLabel(w.weekStart)}</span>
                <span className={cn("text-lg leading-tight tabular-nums", w.expectedGaps > 0 && "text-status-open-foreground font-semibold")}>{w.expectedGaps}</span>
                <span className="sr-only">expected gaps</span>
              </li>
            ))}
          </ol>
          {busy.length === 0 ? (
            <p className="text-sm">No gaps expected in the next 8 weeks.</p>
          ) : (
            <ul className="text-sm">
              {busy.map((w) => (
                <li key={w.weekStart}>
                  <span className="font-medium">Week of {formatDate(w.weekStart)}:</span>{" "}
                  {[w.open && `${w.open} open now`, w.departing && `${w.departing} from departures`, w.timeOff && `${w.timeOff} on time off`].filter(Boolean).join(", ")}
                </li>
              ))}
            </ul>
          )}
          {f.departures.length > 0 && (
            <p className="text-muted-foreground text-xs">
              Leaving with shifts still assigned after their last day:{" "}
              {f.departures.map((d) => `${d.scribe.name} (${formatDate(d.lastDayAvailable)}, ${d.shiftsAfter})`).join(", ")}.
            </p>
          )}
        </div>
      )}
    </ChartCard>
  );
}

const weekLabel = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

const LEVEL: Record<UnfilledRisk["level"], { label: string; variant: "destructive" | "warning" | "secondary" }> = {
  high: { label: "High risk", variant: "destructive" },
  medium: { label: "Medium", variant: "warning" },
  low: { label: "Low", variant: "secondary" },
};

export function UnfilledRiskCard({ limit = 10 }: { limit?: number }) {
  const q = useUnfilledRisk();
  const rows = (q.data ?? []).filter((r) => r.level !== "low");
  return (
    <ChartCard
      title="Likely to go unfilled"
      description="Open shifts in the next 3 weeks that rarely fill."
      info="Judged from how similar shifts (same site and weekday, similar notice) went in the last 6 months. A statistic, not a promise."
      table={q.data && (() => ({ title: "Likely to go unfilled", columns: ["When", "Provider", "Site", "Chance unfilled", "Why"], rows: rows.map((r) => [formatDateTime(r.startsAt), r.provider.name, r.site.name, `${Math.round(r.risk * 100)}%`, r.reasons.join(". ")]) }))}
    >
        {!q.data ? (
          <Skeleton className="h-16" />
        ) : rows.length === 0 ? (
          <p className="text-sm">No open shift looks at risk.</p>
        ) : (
          <ul className="divide-y">
            {rows.slice(0, limit).map((r) => (
              <li key={r.shiftId} className="grid gap-inner py-row first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center gap-stack text-sm">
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
    </ChartCard>
  );
}
