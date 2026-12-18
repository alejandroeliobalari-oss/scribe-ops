/**
 * PPL16: progress that isn't a warning. A small neutral ring with "2 of 4 done"; it turns green
 * only when everything is done. Amber stays for real problems.
 */
import { cn } from "@/lib/utils";

export function ProgressRing({ done, total, label, className }: { done: number; total: number; label?: string; className?: string }) {
  const pct = total ? Math.min(1, done / total) : 0;
  const r = 7;
  const c = 2 * Math.PI * r;
  const complete = total > 0 && done >= total;
  return (
    <span className={cn("inline-flex items-center gap-inner text-xs tabular-nums", complete ? "text-success" : "text-muted-foreground", className)}>
      <svg viewBox="0 0 18 18" className="size-4 -rotate-90" aria-hidden>
        <circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth="2.5" />
        <circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${pct * c} ${c}`} />
      </svg>
      <span>{label ?? `${done} of ${total} done`}</span>
    </span>
  );
}
