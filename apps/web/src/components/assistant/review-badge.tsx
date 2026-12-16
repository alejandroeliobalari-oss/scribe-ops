/** Owned by workstream: AI assistant. Pending-Suggestion count shown next to "Review" in the sidebar. */
import { usePendingCount } from "./api";

export function ReviewBadge() {
  const count = usePendingCount().data?.pending ?? 0;
  if (!count) return null;
  return (
    <span className="bg-primary text-primary-foreground ml-auto rounded-full px-1.5 text-[11px] leading-4 font-medium tabular-nums">
      {count > 99 ? "99+" : count}
    </span>
  );
}
