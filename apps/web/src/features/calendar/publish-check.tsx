/**
 * Pre-publish check (SCH1, docs/adr/0025): one report across the draft Shifts before Publish,
 * shown in the publish dialog. Publishing is never blocked; the manager decides.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { CircleCheck, TriangleAlert } from "lucide-react";
import { PRE_PUBLISH_LABELS, type PrePublishKind, type PrePublishReport } from "@scribe-ops/shared";
import { Skeleton } from "@/components/ui/skeleton";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";

/** Worst first. */
const ORDER: PrePublishKind[] = ["conflict", "rule_block", "avoid", "time_off", "after_last_day", "closed", "untrained", "overtime_week", "overtime_day", "needs", "rule_warn", "unavailable", "travel"];
const SERIOUS = new Set<PrePublishKind>(["conflict", "avoid", "time_off", "after_last_day", "closed"]);

export function PrePublishCheck({ through, onGo }: { through: string; onGo: () => void }) {
  const q = useQuery({
    queryKey: liveKey("shift", "publish-check", through),
    queryFn: () => get<PrePublishReport>(`/api/planning/publish-check?through=${through}`),
    staleTime: 10_000,
  });
  if (q.isPending) return <Skeleton className="h-16" />;
  if (q.isError || !q.data) return <p className="text-sm">Couldn't run the pre-publish check. You can still publish.</p>;
  const r = q.data;
  const kinds = ORDER.filter((k) => r.counts[k]);
  return (
    <section aria-labelledby="ppc-title" className="grid gap-stack rounded-card border p-3">
      <h3 id="ppc-title" className="flex items-center gap-inner text-title-card font-semibold">
        {r.issues.length ? <TriangleAlert className="text-warning-foreground size-4" aria-hidden /> : <CircleCheck className="text-success size-4" aria-hidden />}
        Pre-publish check
      </h3>
      <p className="text-muted-foreground text-xs tabular-nums">
        {r.drafts} draft {r.drafts === 1 ? "shift" : "shifts"}
        {r.open ? `, ${r.open} open (they go up for pickup)` : ""}.{" "}
        {r.issues.length ? `${r.issues.length} ${r.issues.length === 1 ? "thing" : "things"} to look at.` : "Nothing to fix."}
      </p>
      {kinds.length > 0 && (
        <ul className="flex flex-wrap gap-inner" aria-label="Problems by type">
          {kinds.map((k) => (
            <li key={k} className={cn("rounded-control px-1.5 py-0.5 text-xs font-medium tabular-nums", SERIOUS.has(k) ? "bg-destructive/10 text-destructive" : "bg-warning/15 text-warning-foreground")}>
              {PRE_PUBLISH_LABELS[k]}: {r.counts[k]}
            </li>
          ))}
        </ul>
      )}
      {r.issues.length > 0 && (
        <details>
          <summary className="text-link cursor-pointer text-sm font-medium">Show each one</summary>
          <ul className="mt-2 grid max-h-56 gap-inner overflow-y-auto pr-1">
            {r.issues
              .slice()
              .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.date.localeCompare(b.date))
              .map((i, n) => (
                <li key={`${i.shiftId}:${i.kind}:${n}`} className="text-xs">
                  <Link to={`/?view=day&date=${i.date}`} onClick={onGo} className="hover:underline">
                    <span className="font-medium">{i.scribeName ?? "Open"}</span>: {i.shift}
                  </Link>
                  <span className={cn("block", SERIOUS.has(i.kind) ? "text-destructive" : "text-muted-foreground")}>{i.message}</span>
                </li>
              ))}
          </ul>
        </details>
      )}
    </section>
  );
}
