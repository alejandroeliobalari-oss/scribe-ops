import * as React from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * PHO "sticky page actions": on phones the page's main actions (Add shift, Save, Request time off)
 * stay in a bar just above the tab bar on long pages; on wider screens they sit in place.
 */
export function StickyActions({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      data-slot="sticky-actions"
      className={cn(
        "bg-background/95 supports-[backdrop-filter]:bg-background/80 z-sticky sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] -mx-4 flex flex-wrap items-center justify-end gap-2 border-t px-4 py-2 backdrop-blur",
        "md:static md:mx-0 md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * PHO "floating Add button": a round + button bottom right on phones (Android style) for the page's
 * main action. Hidden from md up, where the header button does the job. Give it the action's name.
 */
export function Fab({
  label,
  icon: Icon = Plus,
  onClick,
  className,
}: {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        "bg-brand shadow-modal z-sticky fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] inline-flex size-14 items-center justify-center rounded-2xl text-brand-foreground transition-transform active:scale-95 md:hidden",
        className,
      )}
    >
      <Icon className="size-6" />
    </button>
  );
}
