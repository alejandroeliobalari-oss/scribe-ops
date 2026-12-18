/**
 * MOT4: when a row is handled (approved, done, dismissed) it folds away over 200ms instead of the
 * list jumping. `useLeaving` keeps a removed row on screen, where it was, for `ms`; render it
 * with the `collapse-out` class (index.css) and `aria-hidden`, and nothing inside it is clickable.
 *
 *   const rows = useLeaving(items, (i) => i.id, { resetKey: tab });
 *   rows.map(({ item, leaving }) => <li key={item.id} className={cn(leaving && "collapse-out")} aria-hidden={leaving || undefined}>…)
 *
 * Changing `resetKey` (a tab or a filter) swaps the list without animating the old rows away.
 * Skipped for reduced motion.
 */
import { useLayoutEffect, useRef, useState } from "react";

export interface LeavingRow<T> {
  item: T;
  leaving: boolean;
}

/** Puts rows that are leaving back where they were, among the rows that stay. Pure, for tests. */
export function mergeLeaving<T>(items: T[], key: (t: T) => string, gone: Map<string, { item: T; index: number }>): LeavingRow<T>[] {
  const out: LeavingRow<T>[] = items.map((item) => ({ item, leaving: false }));
  if (!gone.size) return out;
  const present = new Set(items.map(key));
  const back = [...gone.entries()].filter(([k]) => !present.has(k)).sort((a, b) => a[1].index - b[1].index);
  for (const [, g] of back) out.splice(Math.min(g.index, out.length), 0, { item: g.item, leaving: true });
  return out;
}

const reduced = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function useLeaving<T>(items: T[] | undefined, key: (t: T) => string, opts: { ms?: number; resetKey?: unknown } = {}): LeavingRow<T>[] {
  const ms = opts.ms ?? 200;
  const list = items ?? [];
  const prev = useRef<{ items: T[]; reset: unknown } | null>(null);
  const [gone, setGone] = useState<Map<string, { item: T; index: number }>>(() => new Map());

  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = { items: list, reset: opts.resetKey };
    if (!before || before.reset !== opts.resetKey) {
      if (gone.size) setGone(new Map());
      return;
    }
    if (!items || reduced()) return;
    const now = new Set(list.map(key));
    const removed = before.items.map((item, index) => ({ item, index })).filter(({ item }) => !now.has(key(item)));
    if (!removed.length) return;
    setGone((m) => {
      const n = new Map(m);
      for (const r of removed) n.set(key(r.item), r);
      return n;
    });
    setTimeout(
      () =>
        setGone((m) => {
          const n = new Map(m);
          for (const r of removed) n.delete(key(r.item));
          return n;
        }),
      ms,
    );
    // Runs whenever the list changes; `key` is a stable accessor in practice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, opts.resetKey]);

  return mergeLeaving(list, key, gone);
}
