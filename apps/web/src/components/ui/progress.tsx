import { cn } from "@/lib/utils";

/**
 * CMP16: one progress bar. Pass a visible label (or aria-label) and value out of max.
 * Tones: default (action), success, warning, destructive.
 */
export function Progress({
  value,
  max = 100,
  label,
  showValue,
  tone = "default",
  className,
  "aria-label": ariaLabel,
}: {
  value: number;
  max?: number;
  label?: React.ReactNode;
  /** Prints "27 of 40" (or a formatted string you pass) at the end of the label row. */
  showValue?: boolean | string;
  tone?: "default" | "success" | "warning" | "destructive";
  className?: string;
  "aria-label"?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const bar = { default: "bg-primary", success: "bg-success", warning: "bg-warning", destructive: "bg-destructive" }[tone];
  return (
    <div className={cn("grid gap-1.5", className)}>
      {(label || showValue) && (
        <div className="flex items-baseline justify-between gap-3 text-sm">
          {label && <span>{label}</span>}
          {showValue && (
            <span className="text-muted-foreground tabular-nums">{typeof showValue === "string" ? showValue : `${value} of ${max}`}</span>
          )}
        </div>
      )}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-label={ariaLabel ?? (typeof label === "string" ? label : undefined)}
        className="bg-muted h-2 w-full overflow-hidden rounded-full"
      >
        <div className={cn("h-full rounded-full transition-[width] duration-base", bar)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
