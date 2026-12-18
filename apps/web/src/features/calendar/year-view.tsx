/**
 * Coverage year view (SCH10, docs/adr/0025): one row per provider, one cell per week of the
 * year, colored by how many of that week's shifts had a scribe. Tap a cell to open that week.
 */
import { useEffect, useRef, useState } from "react";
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
  // CLV7: a hatch as well as a color, so "under 70%" reads without color.
  low: { cls: "bg-warning/70 bg-[image:repeating-linear-gradient(135deg,transparent_0_2px,oklch(0%_0_0/0.35)_2px_3px)]", label: "Under 70%" },
  none: { cls: "bg-muted", label: "No shifts" },
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function YearView({ onOpenWeek }: { onOpenWeek: (weekStart: string, providerId: string) => void }) {
  const [year, setYear] = useState(() => Number(todayLocal().slice(0, 4)));
  const q = useQuery({ queryKey: liveKey("shift", "year", year), queryFn: () => get<YearCoverage>(`/api/planning/year?year=${year}`), placeholderData: (p) => p });
  const thisWeek = startOfWeek(todayLocal());
  // CLV6: open on this month, not January, so the weeks that have shifts are in view.
  const scroller = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef<number | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el || !q.data || scrolledFor.current === year) return;
    scrolledFor.current = year;
    const cell = el.querySelector<HTMLElement>(`[data-week="${thisWeek}"]`);
    if (!cell) return;
    const pinned = el.querySelector<HTMLElement>("th")?.offsetWidth ?? 0;
    // A few weeks of context before this one.
    el.scrollLeft = Math.max(0, cell.offsetLeft - pinned - 4 * cell.offsetWidth);
  }, [q.data, year, thisWeek]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-stack">
        <div className="flex items-center gap-inner">
          <Button variant="outline" size="icon" aria-label="Previous year" onClick={() => setYear(year - 1)}><ChevronLeft /></Button>
          <h2 className="min-w-16 text-center text-title-card font-semibold tabular-nums" aria-live="polite">{year}</h2>
          <Button variant="outline" size="icon" aria-label="Next year" onClick={() => setYear(year + 1)}><ChevronRight /></Button>
        </div>
        <ul className="text-muted-foreground flex flex-wrap items-center gap-x-stack gap-y-inner text-xs sm:ml-auto" aria-label="Legend">
          {(["full", "high", "mid", "low", "none"] as const).map((b) => (
            <li key={b} className="flex items-center gap-inner"><span className={cn("inline-block size-3.5 rounded-control", BAND[b].cls)} aria-hidden />{BAND[b].label}</li>
          ))}
        </ul>
      </div>
      <p className="text-sm">Each square is a week. Point at or hold a square for its numbers; tap it to open that week. Shifts are made 8 weeks ahead, so later weeks stay empty until then.</p>
      {q.isPending ? (
        <Skeleton className="h-64" />
      ) : q.isError ? (
        <QueryError message="Couldn't load the year." onRetry={() => q.refetch()} className="rounded-card border" />
      ) : !q.data.providers.length ? (
        <EmptyState title={`No shifts in ${year}`} className="rounded-card border" />
      ) : (
        <div ref={scroller} className="overflow-x-auto rounded-card border" tabIndex={0} role="region" aria-label={`Coverage in ${year}, scrolls sideways`}>
          <table className="border-separate border-spacing-0 text-xs">
            <caption className="sr-only">Coverage by provider and week, {year}</caption>
            <thead>
              <tr>
                <th scope="col" className="bg-card sticky left-0 z-sticky min-w-36 border-b px-2 py-1.5 text-left font-medium">Provider</th>
                {q.data.weeks.map((w, i) => {
                  const month = Number(w.slice(5, 7)) - 1;
                  const first = i === 0 || Number(q.data.weeks[i - 1]!.slice(5, 7)) - 1 !== month;
                  return (
                    <th key={w} scope="col" data-week={w} className="border-b px-0 py-1.5 text-left font-normal">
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
                  <th scope="row" className="bg-card sticky left-0 z-sticky max-w-44 truncate border-b px-2 py-1 text-left font-medium">{p.name}</th>
                  {q.data.weeks.map((w) => {
                    const c = p.cells[w];
                    const band = coverageBand(c);
                    const pct = c && c.total ? Math.round((c.assigned / c.total) * 100) : null;
                    const label = `${p.name}, week of ${shortDay(w)}: ${c ? `${c.assigned} of ${c.total} shifts covered (${pct}%)` : "no shifts"}. Opens that week.`;
                    return (
                      <td key={w} className="border-b p-0">
                        {c ? (
                          <button
                            type="button"
                            title={label}
                            aria-label={label}
                            onClick={() => onOpenWeek(w, p.id)}
                            className="group flex size-6 items-center justify-center rounded-control"
                          >
                            <span aria-hidden className={cn("block size-4 rounded-control group-hover:scale-110", BAND[band].cls, w === thisWeek && "ring-foreground/60 ring-1")} />
                          </button>
                        ) : (
                          <span className="flex size-6 items-center justify-center" aria-hidden><span className={cn("block size-4 rounded-control", BAND.none.cls, w === thisWeek && "ring-foreground/60 ring-1")} /></span>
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
