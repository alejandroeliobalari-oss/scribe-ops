import type { QueryClient } from "@tanstack/react-query";
import type { LiveEntity } from "@scribe-ops/shared";

/** Changes of one kind this close together are fetched once more at the end, not once each. */
export const BURST_MS = 400;
/** How often a hidden tab refreshes what still shows while it's hidden. */
export const HIDDEN_MS = 60_000;
/** The lists behind the count in the window title (layouts/nav-counts.ts). */
const TITLE_COUNTS = [
  ["shift", "today", "all"],
  ["suggestion", "count"],
];

/**
 * Turns live events into refetches. Every open screen hears about every change, so this decides how
 * much work one change costs the server:
 * - The first change of a kind refetches at once. More within BURST_MS share one refetch at the end.
 * - A hidden tab only marks its lists as out of date and loads them when someone looks at it again.
 *   Notifications still load (they set the app badge), and the title count refreshes once a minute.
 */
export function createLiveRefresh(qc: QueryClient, doc: Pick<Document, "hidden" | "addEventListener" | "removeEventListener"> = document) {
  const bursts = new Map<LiveEntity, { timer: ReturnType<typeof setTimeout>; again: (() => void)[] }>();
  const missed = new Set<unknown>();
  let titleTimer: ReturnType<typeof setTimeout> | undefined;

  const refetch = (entity: LiveEntity, then: (() => void)[]) => {
    const done = qc.invalidateQueries({ queryKey: [entity] });
    if (then.length) void done.then(() => then.forEach((f) => f()));
  };
  const open = (entity: LiveEntity) => {
    const timer = setTimeout(() => {
      const burst = bursts.get(entity)!;
      bursts.delete(entity);
      if (!burst.again.length) return;
      changed(entity, () => burst.again.forEach((f) => f()));
    }, BURST_MS);
    bursts.set(entity, { timer, again: [] });
  };

  /** Something of this kind changed. `then` runs once the new data is in (not in a hidden tab). */
  function changed(entity: LiveEntity, then: () => void = () => {}): void {
    if (doc.hidden && entity !== "notification") {
      missed.add(entity);
      void qc.invalidateQueries({ queryKey: [entity], refetchType: "none" });
      titleTimer ??= setTimeout(() => {
        titleTimer = undefined;
        if (doc.hidden) for (const queryKey of TITLE_COUNTS) void qc.refetchQueries({ queryKey, exact: true, type: "active", stale: true });
      }, HIDDEN_MS);
      return;
    }
    const burst = bursts.get(entity);
    if (burst) return void burst.again.push(then);
    open(entity);
    refetch(entity, [then]);
  }

  const shown = () => {
    if (doc.hidden || !missed.size) return;
    const kinds = new Set(missed);
    missed.clear();
    // React Query also refetches on focus; cancelRefetch: false joins that request instead of repeating it.
    void qc.refetchQueries({ type: "active", stale: true, predicate: (q) => kinds.has(q.queryKey[0]) }, { cancelRefetch: false });
  };
  doc.addEventListener("visibilitychange", shown);

  return {
    changed,
    stop() {
      doc.removeEventListener("visibilitychange", shown);
      clearTimeout(titleTimer);
      bursts.forEach((b) => clearTimeout(b.timer));
      bursts.clear();
    },
  };
}
