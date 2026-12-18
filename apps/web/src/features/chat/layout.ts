/**
 * Chat layout helpers (UI round 3, CHT1 and CHT6).
 *
 * On a phone a conversation is its own full-screen layer: it covers the app's header and tab
 * bar and follows the visual viewport, so the composer sits right on top of the Android
 * keyboard instead of under it. On wider screens chat fills the window height below the
 * page's own header, and the channel list and messages scroll on their own.
 */
import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

/** From 600px (tablets and unfolded foldables) the list and the conversation sit side by side (TAB3); below it a conversation is a full-screen layer. */
export const WIDE_QUERY = "(min-width: 37.5rem)";

export function useMediaQuery(query: string): boolean {
  const get = () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches;
  const [match, setMatch] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

export interface ViewportBox {
  /** Visible height in CSS pixels: shrinks while the on-screen keyboard is open. */
  height: number;
  /** How far the visible area is scrolled down inside the layout viewport. */
  top: number;
}

const readViewport = (): ViewportBox => {
  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  if (!vv) return { height: typeof window !== "undefined" ? window.innerHeight : 800, top: 0 };
  return { height: Math.round(vv.height), top: Math.round(vv.offsetTop) };
};

/** The part of the screen the person can see, kept up to date as the keyboard opens and closes. */
export function useVisualViewport(enabled = true): ViewportBox {
  const [box, setBox] = useState(readViewport);
  useEffect(() => {
    if (!enabled) return;
    const vv = window.visualViewport;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setBox((prev) => {
        const next = readViewport();
        return prev.height === next.height && prev.top === next.top ? prev : next;
      }));
    };
    update();
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [enabled]);
  return box;
}

/**
 * Sizes an element so it reaches the bottom of the window, leaving the page's bottom padding:
 * chat fills the window without the page itself scrolling (CHT1).
 */
export function useFillHeight(ref: RefObject<HTMLElement | null>, enabled: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!enabled) {
      el.style.height = "";
      return;
    }
    const update = () => {
      const main = el.closest("main");
      const pad = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
      const top = el.getBoundingClientRect().top + window.scrollY;
      el.style.height = `${Math.max(360, window.innerHeight - top - pad)}px`;
    };
    update();
    window.addEventListener("resize", update);
    // Banners above the chat (offline, notices) can come and go.
    const ro = typeof ResizeObserver !== "undefined" && el.parentElement ? new ResizeObserver(update) : null;
    if (ro && el.parentElement) ro.observe(el.parentElement);
    return () => {
      window.removeEventListener("resize", update);
      ro?.disconnect();
      el.style.height = "";
    };
  }, [ref, enabled]);
}
