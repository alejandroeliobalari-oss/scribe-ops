/**
 * Coverage year view (SCH10, docs/adr/0025): one row per provider, one cell per week of the
 * year, colored by how many of that week's shifts had a scribe. Tap a cell to open that week.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { coverageBand, shortDay, startOfWeek, type CoverageBand, type YearCoverage } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, QueryError } from "@/components/empty-state";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";
import { todayLocal } from "./lib";

const BAND: Record<CoverageBand, { cls: string; label: string }> = {
  full: { cls: "bg-success/70", label: "All covered" },
  high: { cls: "bg-success/35", label: "90% or more" },
  mid: { cls: "bg-warning/50", label: "70 to 89%" },
  low: { cls: "bg-destructive/60", label: "Under 70%" },
  none: { cls: "bg-muted", label: "No shifts" },
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function YearView({ onOpenWeek }: { onOpenWeek: (weekStart: string, providerId: string) => void }) {
  const [year, setYear] = useState(() => Number(todayLocal().slice(0, 4)));
  const q = useQuery({ queryKey: liveKey("shift", "year", year), queryFn: () => get<YearCoverage>(`/api/planning/year?year=${year}`), placeholderData: (p) => p });
  const thisWeek = startOfWeek(todayLocal());
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Previous year" onClick={() => setYear(year - 1)}><ChevronLeft /></Button>
          <h2 className="min-w-16 text-center text-base font-semibold tabular-nums" aria-live="polite">{year}</h2>
          <Button variant="outline" size="icon" aria-label="Next year" onClick={() => setYear(year + 1)}><ChevronRight /></Button>
        </div>
        <ul className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:ml-auto" aria-label="Legend">
          {(["full", "high", "mid", "low", "none"] as const).map((b) => (
            <li key={b} className="flex items-center gap-1"><span className={cn("inline-block size-3 rounded-sm", BAND[b].cls)} aria-hidden />{BAND[b].label}</li>
          ))}
        </ul>
      </div>
      <p className="text-muted-foreground text-sm">Each square is a week. Shifts are made 8 weeks ahead, so later weeks stay empty until then.</p>
      {q.isPending ? (
        <Skeleton className="h-64" />
      ) : q.isError ? (
        <QueryError message="Couldn't load the year." onRetry={() => q.refetch()} className="rounded-lg border" />
      ) : !q.data.providers.length ? (
        <EmptyState title={`No shifts in ${year}`} className="rounded-lg border" />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="border-separate border-spacing-0 text-xs">
            <caption className="sr-only">Coverage by provider and week, {year}</caption>
            <thead>
              <tr>
                <th scope="col" className="bg-card sticky left-0 z-10 min-w-36 border-b px-2 py-1.5 text-left font-medium">Provider</th>
                {q.data.weeks.map((w, i) => {
                  const month = Number(w.slice(5, 7)) - 1;
                  const first = i === 0 || Number(q.data.weeks[i - 1]!.slice(5, 7)) - 1 !== month;
                  return (
                    <th key={w} scope="col" className="border-b px-0 py-1.5 text-left font-normal">
                      <span className="sr-only">Week of {shortDay(w)}</span>
                      <span aria-hidden className="text-muted-foreground inline-block w-6">{first && w.slice(0, 4) === String(year) ? MONTHS[month] : ""}</span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {q.data.providers.map((p) => (
                <tr key={p.id}>
                  <th scope="row" className="bg-card sticky left-0 z-10 max-w-44 truncate border-b px-2 py-1 text-left font-medium">{p.name}</th>
                  {q.data.weeks.map((w) => {
                    const c = p.cells[w];
                    const band = coverageBand(c);
                    const label = `${p.name}, week of ${shortDay(w)}: ${c ? `${c.assigned} of ${c.total} shifts covered` : "no shifts"}`;
                    return (
                      <td key={w} className="border-b p-0">
                        {c ? (
                          <button
                            type="button"
                            title={label}
                            aria-label={label}
                            onClick={() => onOpenWeek(w, p.id)}
                            className="group focus-visible:ring-ring flex size-6 items-center justify-center rounded-sm outline-none focus-visible:ring-2"
                          >
                            <span aria-hidden className={cn("block size-4 rounded-sm group-hover:scale-110", BAND[band].cls, w === thisWeek && "ring-foreground/60 ring-1")} />
                          </button>
                        ) : (
                          <span className="flex size-6 items-center justify-center" aria-hidden><span className={cn("block size-4 rounded-sm", BAND.none.cls, w === thisWeek && "ring-foreground/60 ring-1")} /></span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
