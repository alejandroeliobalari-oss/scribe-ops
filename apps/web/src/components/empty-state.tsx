import type { LucideIcon } from "lucide-react";
import { AlertCircle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { emptyDescription, emptyTitle } from "@/components/ui/pro";

/**
 * What to show when a list has nothing in it: say why, and offer the next step.
 * CMP12: `size="compact"` is one line for a section inside a card (Time off, Tasks, Training);
 * the default tall one is for a whole page or a page-wide list.
 */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  size = "page",
  className,
}: {
  icon?: LucideIcon;
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  size?: "page" | "compact";
  className?: string;
}) {
  if (size === "compact") {
    return (
      <div data-slot="empty-state" className={cn("text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 py-2 text-sm", className)}>
        {Icon && <Icon className="size-4 shrink-0" aria-hidden />}
        <span className="text-foreground">{title}</span>
        {children && <span>{children}</span>}
        {action && <span className="ml-auto">{action}</span>}
      </div>
    );
  }
  return (
    <div data-slot="empty-state" className={cn("flex flex-col items-center gap-2 px-4 py-8 text-center", className)}>
      {Icon && (
        <span className="bg-neutral-900/5 dark:bg-neutral-100/5 text-muted-foreground mb-1 inline-flex size-9 items-center justify-center rounded-[var(--rb-r-lg,10px)]">
          <Icon className="size-5" aria-hidden />
        </span>
      )}
      {/* React Bits Pro App UI empty state type (docs/adr/0054). */}
      <p className={emptyTitle}>{title}</p>
      {children && <p className={cn(emptyDescription, "max-w-sm")}>{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** A failed load, with a way to try again. */
export function QueryError({ message, onRetry, className }: { message?: string; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" className={cn("text-destructive flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 text-sm", className)}>
      <AlertCircle className="size-4 shrink-0" aria-hidden />
      <span className="flex-1">{message ?? "Couldn't load this. Check your connection."}</span>
      {onRetry && (
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RotateCcw /> Try again
        </Button>
      )}
    </div>
  );
}
