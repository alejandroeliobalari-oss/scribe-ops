import * as React from "react";
import { cn } from "@/lib/utils";
import { tooltip as proTooltip } from "./pro";
import { hidePopover, placeFloating, showPopover } from "@/lib/floating";

/**
 * CMP8: one tooltip for mouse, keyboard and touch. Opens on hover (short delay), on keyboard focus,
 * and on tap-and-hold on a phone, where a browser title never shows. Sits in the top layer, so it
 * shows above dialogs too.
 *
 *   <Tooltip content="Copy week"><Button size="icon" aria-label="Copy week"><Copy /></Button></Tooltip>
 *
 * Icon-only buttons still need their own aria-label: the tooltip repeats it for sighted people.
 * `<TitleTooltips />` (mounted once in App) upgrades every remaining `title=` hint in the app to this
 * tooltip, so older screens get it without changes.
 */
const SHOW_DELAY = 350;
const HOLD_MS = 450;

const bubble =
  // React Bits Pro App UI tooltip (docs/adr/0054).
  cn(proTooltip, "max-w-72 px-2.5 py-1.5 text-pretty m-0 border-0 inset-auto");

export function Tooltip({
  content,
  children,
  side = "top",
  id: idProp,
  tap = false,
}: {
  content: React.ReactNode;
  children: React.ReactElement<React.HTMLAttributes<HTMLElement> & { ref?: React.Ref<HTMLElement> }>;
  side?: "top" | "bottom";
  /** Id of the bubble, so another element (a field) can be described by it. */
  id?: string;
  /** The trigger exists only to show the tip: a click or tap opens it, and it stays until you look away. */
  tap?: boolean;
}) {
  const auto = React.useId();
  const id = idProp ?? auto;
  const tip = React.useRef<HTMLSpanElement>(null);
  const anchor = React.useRef<HTMLElement | null>(null);
  const timer = React.useRef(0);
  const open = React.useCallback(
    (delay: number) => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        if (!tip.current || !anchor.current) return;
        showPopover(tip.current);
        placeFloating(tip.current, anchor.current, side);
      }, delay);
    },
    [side],
  );
  const close = React.useCallback(() => {
    window.clearTimeout(timer.current);
    hidePopover(tip.current);
  }, []);
  React.useEffect(() => close, [close]);
  // A tapped tip has no pointer to leave it, so the next press anywhere else closes it.
  React.useEffect(() => {
    if (!tap) return;
    const away = (e: PointerEvent) => {
      if (tip.current?.matches(":popover-open") && !anchor.current?.contains(e.target as Node)) close();
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [tap, close]);
  const child = React.Children.only(children);
  const p = child.props;
  const trigger = React.cloneElement(child, {
    ref: (el: HTMLElement | null) => {
      anchor.current = el;
    },
    "aria-describedby": [p["aria-describedby"], id].filter(Boolean).join(" "),
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
      p.onPointerEnter?.(e);
      if (e.pointerType === "mouse") open(SHOW_DELAY);
    },
    onPointerLeave: (e: React.PointerEvent<HTMLElement>) => {
      p.onPointerLeave?.(e);
      if (!tap || e.pointerType === "mouse") close();
    },
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      p.onPointerDown?.(e);
      if (tap) return;
      if (e.pointerType !== "mouse") open(HOLD_MS);
      else close();
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      p.onPointerUp?.(e);
      if (tap) return;
      if (e.pointerType !== "mouse") window.setTimeout(close, 1500);
    },
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      p.onClick?.(e);
      if (tap) open(0);
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      p.onFocus?.(e);
      if (e.currentTarget.matches(":focus-visible")) open(0);
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      p.onBlur?.(e);
      close();
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      p.onKeyDown?.(e);
      if (e.key === "Escape") close();
    },
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
      p.onContextMenu?.(e);
      if ((e.nativeEvent as PointerEvent).pointerType === "touch") e.preventDefault();
    },
  } as React.HTMLAttributes<HTMLElement>);
  return (
    <>
      {trigger}
      <span ref={tip} id={id} role="tooltip" popover="manual" className={bubble}>
        {content}
      </span>
    </>
  );
}

/** Has a name a screen reader can read, without the title attribute? */
function hasName(el: Element) {
  return !!(el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.textContent?.trim() || (el as HTMLInputElement).labels?.length);
}

/** Moves title="" into our tooltip, keeping it as the accessible name or description. */
function upgrade(el: HTMLElement): string | null {
  const title = el.getAttribute("title");
  if (title) {
    if (!hasName(el)) el.setAttribute("aria-label", title);
    else if (!el.getAttribute("aria-description")) el.setAttribute("aria-description", title);
    el.removeAttribute("title");
    el.dataset.tooltip = title;
  }
  return el.dataset.tooltip ?? null;
}

/**
 * Upgrades every title= hint in the app to the shared tooltip (CMP8): hover, keyboard focus and
 * tap-and-hold. Mount once near the root.
 */
export function TitleTooltips() {
  const tip = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = tip.current;
    if (!el) return;
    let timer = 0;
    let current: HTMLElement | null = null;
    const target = (t: EventTarget | null) =>
      t instanceof Element ? (t.closest<HTMLElement>("[title]:not(svg *):not(iframe), [data-tooltip]") ?? null) : null;
    const show = (anchor: HTMLElement, delay: number) => {
      const text = upgrade(anchor);
      if (!text) return;
      window.clearTimeout(timer);
      current = anchor;
      timer = window.setTimeout(() => {
        if (current !== anchor || !anchor.isConnected) return;
        el.textContent = text;
        showPopover(el);
        placeFloating(el, anchor, "top");
      }, delay);
    };
    const hide = () => {
      window.clearTimeout(timer);
      current = null;
      hidePopover(el);
    };
    const over = (e: PointerEvent) => {
      const t = target(e.target);
      if (t === current) return;
      if (!t) return hide();
      if (e.pointerType === "mouse") show(t, SHOW_DELAY);
      else upgrade(t);
    };
    const down = (e: PointerEvent) => {
      const t = target(e.target);
      hide();
      if (t && e.pointerType !== "mouse") show(t, HOLD_MS);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType === "mouse") return;
      // Release before the hold: cancel. After it: leave the tip up a moment to read.
      if (el.matches(":popover-open")) window.setTimeout(hide, 1500);
      else hide();
    };
    const focus = (e: FocusEvent) => {
      const t = target(e.target);
      if (t && (e.target as Element).matches(":focus-visible")) show(t, 0);
      else hide();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && hide();
    const ctx = (e: MouseEvent) => {
      if (current && (e as PointerEvent).pointerType === "touch") e.preventDefault();
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", hide);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", hide);
    document.addEventListener("keydown", key);
    document.addEventListener("contextmenu", ctx);
    window.addEventListener("scroll", hide, true);
    return () => {
      hide();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", hide);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", key);
      document.removeEventListener("contextmenu", ctx);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);
  return <div ref={tip} role="tooltip" popover="manual" className={cn(bubble)} />;
}
