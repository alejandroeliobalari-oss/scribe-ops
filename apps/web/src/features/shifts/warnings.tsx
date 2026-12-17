/** Shift Warnings (conflicts, time off, overtime) as a short list of chips. */
import { AlertTriangle, CalendarX, Clock, Ban } from "lucide-react";
import type { ShiftWarning } from "@scribe-ops/shared";
import { cn } from "@/lib/utils";

const ICON = { conflict: Ban, time_off: CalendarX, after_last_day: CalendarX, overtime_week: Clock, overtime_day: Clock, unavailable: CalendarX } as const;

export function ShiftWarnings({ warnings, className }: { warnings: ShiftWarning[] | undefined; className?: string }) {
  if (!warnings?.length) return null;
  return (
    <span role="list" className={cn("flex flex-wrap gap-1.5", className)} aria-label="Warnings">
      {warnings.map((w) => {
        const Icon = ICON[w.kind] ?? AlertTriangle;
        const blocking = w.kind === "conflict";
        return (
          <span
            role="listitem"
            key={w.kind}
            className={cn(
              "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium",
              blocking ? "bg-destructive/10 text-destructive" : "bg-warning/15 text-warning-foreground",
            )}
          >
            <Icon className="size-3.5 shrink-0" aria-hidden />
            {w.message}
          </span>
        );
      })}
    </span>
  );
}
