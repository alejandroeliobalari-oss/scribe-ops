/** Owned by workstream: AI assistant. Pending-Suggestion count shown next to "Review" in the sidebar and tab bar. */
import { usePendingCount } from "./api";

export function ReviewBadge() {
  const count = usePendingCount().data?.pending ?? 0;
  if (!count) return null;
  return (
    <span className="bg-primary text-primary-foreground ml-auto inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-pill px-1.5 text-xs leading-none font-medium tabular-nums">
      {count > 99 ? "99+" : count}
      <span className="sr-only"> waiting for review</span>
    </span>
  );
}

/** Compact version for the phone tab bar icon. */
export function ReviewDot() {
  const count = usePendingCount().data?.pending ?? 0;
  if (!count) return null;
  return (
    <span className="bg-primary ring-card absolute -top-0.5 -right-1 size-2.5 rounded-pill ring-2">
      <span className="sr-only">{count} waiting for review</span>
    </span>
  );
}
