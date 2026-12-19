/**
 * PRF4: long lists draw only what's on screen once they pass LONG_LIST rows.
 *
 * - Tables (DataTable) use `useWindowedRows`: rows outside the window (plus a margin) aren't
 *   rendered; spacer rows keep the scrollbar and the page height right. Table rows can't use
 *   CSS containment, so this is done in script.
 * - Lists of blocks (phone cards, Activity, chat messages) add the `offscreen-skip` class
 *   (index.css, content-visibility): they stay in the page, for find-in-page and screen readers,
 *   but the browser skips laying out and painting the ones far off screen.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

export const LONG_LIST = 200;

/** Which rows to draw, given where the list sits on screen. Pure, for tests. */
export function windowRange(o: { count: number; rowHeight: number; listTop: number; viewportHeight: number; overscan?: number }): { start: number; end: number } {
  const over = o.overscan ?? 10;
  const h = Math.max(1, o.rowHeight);
  const first = Math.floor(-o.listTop / h);
  const last = Math.ceil((-o.listTop + o.viewportHeight) / h);
  const start = Math.max(0, Math.min(o.count, first - over));
  const end = Math.max(start, Math.min(o.count, last + over));
  return { start, end };
}

/**
 * Window of rows for a long table that scrolls with the page. `ref` is the <tbody>. Returns all
 * rows when `count` is at most LONG_LIST.
 */
export function useWindowedRows(ref: RefObject<HTMLElement | null>, count: number) {
  const on = count > LONG_LIST;
  const height = useRef(44);
  const [range, setRange] = useState({ start: 0, end: on ? Math.min(count, 60) : count });

  useLayoutEffect(() => {
    if (!on) return setRange({ start: 0, end: count });
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Average the drawn rows (not the spacers), so the estimate follows density, text size
        // and rows that wrap onto two lines.
        const rows = el.querySelectorAll<HTMLElement>(":scope > tr:not([data-spacer])");
        let sum = 0;
        rows.forEach((r) => (sum += r.offsetHeight));
        if (rows.length && sum) height.current = sum / rows.length;
        const r = windowRange({ count, rowHeight: height.current, listTop: el.getBoundingClientRect().top, viewportHeight: window.innerHeight });
        setRange((p) => (p.start === r.start && p.end === r.end ? p : r));
      });
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [on, count, ref]);

  if (!on) return { on, start: 0, end: count, padTop: 0, padBottom: 0 };
  // A shorter list (a filter) is measured again by the effect above; until then stay in bounds.
  const end = Math.min(range.end, count);
  const start = Math.min(range.start, end);
  return { on, start, end, padTop: start * height.current, padBottom: Math.max(0, count - end) * height.current };
}

/** Rows of a long block list (cards, not a table) drawn at first; more follow as you scroll. */
export const REVEAL_STEP = 40;

/**
 * For long lists of heavy rows (Open Shifts, Tasks): draw the first `step` rows, then the next
 * batch each time the end of the list comes within a screen of view, so the page shows at once
 * instead of drawing hundreds of rows first (docs/performance.md). Everything is drawn before
 * printing. Put `sentinel` right after the list; it also offers "Show all".
 */
export function useRevealMore(count: number, step = REVEAL_STEP) {
  const [shown, setShown] = useState(step);
  const ref = useRef<HTMLDivElement | null>(null);
  const more = shown < count;
  useLayoutEffect(() => {
    const all = () => setShown(Number.MAX_SAFE_INTEGER);
    window.addEventListener("beforeprint", all);
    return () => window.removeEventListener("beforeprint", all);
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!more || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setShown((n) => n + step), { rootMargin: "100% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [more, step, shown]);
  return { shown: Math.min(shown, count), more, ref, showAll: () => setShown(Number.MAX_SAFE_INTEGER) };
}
