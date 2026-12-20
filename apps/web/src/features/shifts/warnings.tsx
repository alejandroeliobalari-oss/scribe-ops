/** Shift Warnings (conflicts, time off, overtime) as a short list of chips. */
import { AlertTriangle, CalendarOff, CalendarX, Car, Clock, Ban, Languages, ShieldAlert, ShieldX, type LucideIcon } from "lucide-react";
import type { ShiftWarning, ShiftWarningKind } from "@scribe-ops/shared";
import { cn } from "@/lib/utils";

const ICON: Record<ShiftWarningKind, LucideIcon> = {
  conflict: Ban,
  time_off: CalendarX,
  after_last_day: CalendarX,
  overtime_week: Clock,
  overtime_day: Clock,
  travel: Car,
  closed: CalendarOff,
  unavailable: CalendarX,
  needs: Languages,
  rule_warn: ShieldAlert,
  rule_block: ShieldX,
};

export function ShiftWarnings({ warnings, className }: { warnings: ShiftWarning[] | undefined; className?: string }) {
  if (!warnings?.length) return null;
  return (
    <span role="list" className={cn("flex flex-wrap gap-inner", className)} aria-label="Warnings">
      {warnings.map((w) => {
        const Icon = ICON[w.kind] ?? AlertTriangle;
        // Hard-block shift rules (docs/adr/0064) stop managers too, so they read like a conflict.
        const blocking = w.kind === "conflict" || w.kind === "rule_block";
        return (
          <span
            role="listitem"
            key={`${w.kind}:${w.message}`}
            className={cn(
              "inline-flex items-center gap-inner rounded-control px-1.5 py-0.5 text-xs font-medium",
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
