import { useMemo, useRef } from "react";

/**
 * PHO "swipe between days and weeks": horizontal swipe handlers for touch. Ignores mostly-vertical
 * moves (scrolling) and swipes that start inside something that scrolls sideways.
 *
 *   const swipe = useSwipe({ onLeft: nextWeek, onRight: prevWeek });
 *   <div {...swipe}>…</div>
 */
export function useSwipe({ onLeft, onRight, threshold = 60 }: { onLeft?: () => void; onRight?: () => void; threshold?: number }) {
  const s = useRef<{ x: number; y: number; t: number } | null>(null);
  const cbs = useRef({ onLeft, onRight });
  cbs.current = { onLeft, onRight };
  return useMemo(
    () => ({
      onTouchStart(e: React.TouchEvent) {
        const el = e.target as HTMLElement;
        if (el.closest("[data-no-swipe], input, textarea, select, [role=slider]")) return;
        let p: HTMLElement | null = el;
        while (p && p !== e.currentTarget) {
          if (p.scrollWidth > p.clientWidth + 1 && getComputedStyle(p).overflowX !== "visible") return;
          p = p.parentElement;
        }
        const t = e.touches[0]!;
        s.current = { x: t.clientX, y: t.clientY, t: Date.now() };
      },
      onTouchEnd(e: React.TouchEvent) {
        const start = s.current;
        s.current = null;
        if (!start) return;
        const t = e.changedTouches[0]!;
        const dx = t.clientX - start.x;
        const dy = t.clientY - start.y;
        if (Math.abs(dx) < threshold || Math.abs(dy) > Math.abs(dx) * 0.6 || Date.now() - start.t > 800) return;
        if (dx < 0) cbs.current.onLeft?.();
        else cbs.current.onRight?.();
      },
    }),
    [threshold],
  );
}
