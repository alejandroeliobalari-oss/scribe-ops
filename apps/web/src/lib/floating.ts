import { useMemo, useRef } from "react";

/**
 * Placement for floating parts of the kit (tooltip, menu, combobox list). They render with the
 * browser's popover attribute, so they sit in the top layer above dialogs without z-index numbers,
 * and are positioned here next to their anchor: below by default, flipped above when there is no
 * room, and kept inside the screen.
 */
export type Placement = "bottom-start" | "bottom-end" | "top" | "bottom";

export function placeFloating(floating: HTMLElement, anchor: DOMRect | HTMLElement, placement: Placement = "bottom-start", gap = 6) {
  const a = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const margin = 8;
  // Reset before measuring so the previous position doesn't constrain the size.
  floating.style.position = "fixed";
  floating.style.margin = "0";
  floating.style.inset = "auto";
  const f = floating.getBoundingClientRect();
  const wantsTop = placement === "top";
  const roomBelow = vh - a.bottom - gap - margin;
  const roomAbove = a.top - gap - margin;
  const above = wantsTop ? roomAbove >= f.height || roomAbove > roomBelow : roomBelow < f.height && roomAbove > roomBelow;
  let top = above ? a.top - gap - f.height : a.bottom + gap;
  top = Math.max(margin, Math.min(top, vh - margin - f.height));
  let left =
    placement === "bottom-end" ? a.right - f.width
    : placement === "top" || placement === "bottom" ? a.left + a.width / 2 - f.width / 2
    : a.left;
  left = Math.max(margin, Math.min(left, vw - margin - f.width));
  floating.style.top = `${Math.round(top)}px`;
  floating.style.left = `${Math.round(left)}px`;
  floating.dataset.side = above ? "top" : "bottom";
}

/** Popover API is in every browser Roster supports; this guards old test runners. */
export function canPopover(el: HTMLElement | null): el is HTMLElement & { showPopover(): void; hidePopover(): void } {
  return !!el && typeof (el as HTMLElement & { showPopover?: unknown }).showPopover === "function";
}

export function showPopover(el: HTMLElement | null) {
  if (!canPopover(el)) return;
  try {
    if (!el.matches(":popover-open")) el.showPopover();
  } catch {
    /* already open or detached */
  }
}

export function hidePopover(el: HTMLElement | null) {
  if (!canPopover(el)) return;
  try {
    if (el.matches(":popover-open")) el.hidePopover();
  } catch {
    /* already closed */
  }
}

/** Calls `fn` after the pointer stays down for `ms` without moving (long-press, PHO and CMP8). */
export function useLongPress(fn: (at: { clientX: number; clientY: number; target: EventTarget | null }) => void, ms = 500) {
  const state = useRef({ timer: 0, x: 0, y: 0 });
  const cb = useRef(fn);
  cb.current = fn;
  return useMemo(() => {
    const clear = () => window.clearTimeout(state.current.timer);
    return {
      onPointerDown(e: React.PointerEvent) {
        if (e.pointerType === "mouse") return;
        const { clientX, clientY, target } = e;
        clear();
        state.current = {
          x: clientX,
          y: clientY,
          timer: window.setTimeout(() => cb.current({ clientX, clientY, target }), ms),
        };
      },
      onPointerMove(e: React.PointerEvent) {
        if (Math.abs(e.clientX - state.current.x) > 8 || Math.abs(e.clientY - state.current.y) > 8) clear();
      },
      onPointerUp: clear,
      onPointerCancel: clear,
      onContextMenu(e: React.MouseEvent) {
        // Long-press on Android also fires contextmenu: show ours, not the browser's.
        if ((e.nativeEvent as PointerEvent).pointerType && (e.nativeEvent as PointerEvent).pointerType !== "mouse") e.preventDefault();
      },
    };
  }, [ms]);
}
