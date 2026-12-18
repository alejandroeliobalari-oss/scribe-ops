import * as React from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * MOT9: progress for jobs that take a while (Import, Draft a week, Ask Roster). Instead of a lone
 * spinner it shows the steps, which one is running, how long it has been running, a count of
 * what's being worked on, and Cancel when the job can really be stopped.
 *
 *   <JobProgress label="Importing" steps={["Check the file", "Import 120 shifts", "Show what changed"]}
 *     current={1} count="120 rows" onCancel={stop} />
 *
 * Steps are what Roster actually does, in order; `current` is the one running now. Leave
 * `onCancel` out when stopping isn't possible (the server would finish anyway). Nothing shows for
 * the first 400ms, so a quick job doesn't flash.
 */
export function JobProgress({
  label,
  steps,
  current,
  count,
  onCancel,
  className,
}: {
  /** Names the progress region for screen readers, e.g. "Drafting the week". */
  label: string;
  steps: string[];
  current: number;
  count?: React.ReactNode;
  onCancel?: () => void;
  className?: string;
}) {
  const started = React.useRef(Date.now());
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  if (now - started.current < 400) return <Delay onDue={() => setNow(Date.now())} />;
  const secs = Math.max(0, Math.floor((now - started.current) / 1000));
  const elapsed = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  return (
    <div role="status" aria-label={label} data-slot="job-progress" className={cn("bg-card space-y-2 rounded-card border p-3", className)}>
      <ol className="grid gap-1.5 text-sm">
        {steps.map((s, i) => (
          <li key={s} aria-current={i === current ? "step" : undefined} className={cn("flex items-center gap-stack", i > current && "text-muted-foreground", i === current && "font-medium")}>
            {i < current ? (
              <CheckCircle2 className="text-success size-4 shrink-0" aria-hidden />
            ) : i === current ? (
              <Loader2 className="text-link size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <span className="grid size-4 shrink-0 place-items-center rounded-pill border text-[0.625rem] tabular-nums" aria-hidden>
                {i + 1}
              </span>
            )}
            <span className="min-w-0">{s}</span>
            {i === current && (
              <time className="text-muted-foreground ml-auto text-xs tabular-nums" aria-hidden>
                {elapsed}
              </time>
            )}
          </li>
        ))}
      </ol>
      {(count || onCancel) && (
        <div className="flex items-center justify-between gap-stack border-t pt-2">
          <span className="text-muted-foreground text-xs tabular-nums">{count}</span>
          {onCancel && (
            <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** Re-renders once the 400ms grace is over (the 1s clock would be late). */
function Delay({ onDue }: { onDue: () => void }) {
  React.useEffect(() => {
    const t = setTimeout(onDue, 400);
    return () => clearTimeout(t);
  }, [onDue]);
  return null;
}
