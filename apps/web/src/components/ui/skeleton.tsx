import * as React from "react";
import { cn } from "@/lib/utils";
// Placeholder fill: React Bits Pro App UI skeletonLine color (docs/adr/0054).

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="skeleton" role="status" aria-label="Loading" className={cn("bg-neutral-900/8 dark:bg-neutral-100/8 animate-pulse rounded-control", className)} {...props} />;
}

/** Loading placeholder shaped like a list: one bar per row, with a shorter second line (round 2 LOO5). */
function SkeletonRows({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div data-slot="skeleton" role="status" aria-label="Loading" className={cn("divide-border divide-y", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="space-y-inner py-row">
          <div className="bg-neutral-900/8 dark:bg-neutral-100/8 h-3.5 w-2/5 animate-pulse rounded-control" />
          <div className="bg-neutral-900/8 dark:bg-neutral-100/8 h-3 w-3/5 animate-pulse rounded-control" />
        </div>
      ))}
    </div>
  );
}

/** Loading placeholder shaped like a card: title, two lines and an action (round 2 LOO5). */
function SkeletonCard({ className }: { className?: string }) {
  return (
    <div data-slot="skeleton" role="status" aria-label="Loading" className={cn("rounded-card space-y-3 border p-4", className)}>
      <div className="bg-neutral-900/8 dark:bg-neutral-100/8 h-4 w-1/3 animate-pulse rounded-control" />
      <div className="bg-neutral-900/8 dark:bg-neutral-100/8 h-3 w-4/5 animate-pulse rounded-control" />
      <div className="bg-neutral-900/8 dark:bg-neutral-100/8 h-3 w-3/5 animate-pulse rounded-control" />
      <div className="bg-neutral-900/8 dark:bg-neutral-100/8 h-control w-24 animate-pulse rounded-control" />
    </div>
  );
}

export { Skeleton, SkeletonRows, SkeletonCard };
