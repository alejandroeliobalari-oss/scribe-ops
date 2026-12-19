import * as React from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { Link } from "react-router";
import { cn } from "@/lib/utils";
import { statLabel, typeHeadingSm } from "./pro";

/**
 * CMP16: one stat tile (Metrics, portal hours, Leaving soon, Today). A label, a big number with
 * aligned figures, an optional unit, a change against the previous period (REP trend arrows), and an
 * optional link to the list behind the number (REP "tap a tile to see the list").
 *
 *   <Stat label="Fill rate" value="94" unit="%" change={{ value: "+3 points", direction: "up", good: true }} to="/coverage" />
 */
export function Stat({
  label,
  value,
  unit,
  hint,
  change,
  to,
  onClick,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  unit?: string;
  hint?: React.ReactNode;
  change?: { value: string; direction: "up" | "down" | "flat"; /** Is this direction good news? Colors it. */ good?: boolean };
  to?: string;
  onClick?: () => void;
  className?: string;
}) {
  const Arrow = change?.direction === "up" ? ArrowUpRight : change?.direction === "down" ? ArrowDownRight : Minus;
  const body = (
    <>
      <span className={statLabel}>{label}</span>
      <span className="flex items-baseline gap-1">
        <span className={cn(typeHeadingSm, "tabular-nums")}>{value}</span>
        {unit && <span className="text-muted-foreground text-sm">{unit}</span>}
      </span>
      {change && (
        <span
          className={cn(
            "inline-flex items-center gap-1 text-xs font-medium",
            change.direction === "flat" || change.good == null ? "text-muted-foreground" : change.good ? "text-success" : "text-warning-foreground",
          )}
        >
          <Arrow className="size-3.5" aria-hidden />
          {change.value}
        </span>
      )}
      {hint && <span className="text-muted-foreground text-xs leading-normal">{hint}</span>}
    </>
  );
  const cls = cn("bg-card rounded-[var(--rb-r-lg,10px)] flex min-w-0 flex-col gap-1.5 border p-4 text-left", className);
  const interactive = "hover:bg-accent/50 active:bg-accent transition-colors";
  if (to) return <Link to={to} data-slot="stat" className={cn(cls, interactive)}>{body}</Link>;
  if (onClick) return <button type="button" data-slot="stat" onClick={onClick} className={cn(cls, interactive)}>{body}</button>;
  return <div data-slot="stat" className={cls}>{body}</div>;
}

/** A row of stat tiles that wraps by the space it has, not the screen width. */
export function StatGrid({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cn("grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3", className)} {...props} />;
}
