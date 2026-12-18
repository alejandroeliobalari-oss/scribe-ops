import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * LOO5: loading placeholders shaped like what's coming, so the page doesn't jump when data
 * arrives. Choose the one that matches the content: rows of a list, cards in a grid, or stat tiles.
 */
export function ListSkeleton({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cn("divide-y", className)}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="grid flex-1 gap-1.5">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CardsSkeleton({ cards = 3, className }: { cards?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cn("grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4", className)}>
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="rounded-card grid gap-3 border p-5">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-3 w-4/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
      ))}
    </div>
  );
}

export function StatsSkeleton({ tiles = 4, className }: { tiles?: number; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={cn("grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3", className)}>
      {Array.from({ length: tiles }, (_, i) => (
        <div key={i} className="rounded-card grid gap-2 border p-4">
          <Skeleton className="h-3 w-2/3" />
          <Skeleton className="h-6 w-1/3" />
        </div>
      ))}
    </div>
  );
}
