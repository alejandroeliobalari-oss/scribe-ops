/**
 * MOT2: page and tab changes animate with the browser's View Transitions instead of a hard cut.
 *
 * - `withViewTransition(update)` runs a state change inside a transition (tabs, list to detail).
 * - `useLinkTransitions()` (mounted once inside the router) animates clicks on in-app links that
 *   opt in: links marked `data-vt`, or inside an area marked `data-vt-scope` (the sidebar, the
 *   phone tab bar, the portal tabs). It stops React Router's own handling of that click and makes
 *   the same navigation inside a transition, then finishes when the new page has rendered. The
 *   link's own onClick still runs. Opt-in, because some links (table rows) handle plain clicks
 *   themselves and must not be turned into page changes.
 * - `navigateWithTransition(navigate, to)` for list-to-detail changes made in code.
 *
 * Skipped when the browser has no View Transitions, when the person asked for reduced motion,
 * and under automated browsers (the e2e suite), so nothing waits on an animation there.
 * Mark a link or an area `data-no-transition` to opt out.
 */
import { useEffect, useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { useLocation, useNavigate } from "react-router";

type Doc = Document & { startViewTransition?: (cb: () => void | Promise<void>) => { finished: Promise<void> } };

export function canTransition(): boolean {
  if (typeof document === "undefined") return false;
  if (!(document as Doc).startViewTransition) return false;
  if (typeof navigator !== "undefined" && navigator.webdriver) return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Runs `update` (a synchronous state change) inside a view transition when one can run. */
export function withViewTransition(update: () => void): void {
  if (!canTransition()) return update();
  (document as Doc).startViewTransition!(() => flushSync(update));
}

/**
 * Whether a click on `a` should become an animated in-app navigation. Pure, so it is unit tested.
 * Only plain left clicks on same-origin links to another path qualify.
 */
export function transitionTarget(
  a: { href: string; target: string; hasAttribute(n: string): boolean; closest(sel: string): unknown },
  e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean },
  here: { origin: string; pathname: string },
): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  if ((a.target && a.target !== "_self") || a.hasAttribute("download")) return null;
  if (!a.closest("[data-vt], [data-vt-scope]") || a.closest("[data-no-transition]")) return null;
  let url: URL;
  try {
    url = new URL(a.href, here.origin);
  } catch {
    return null;
  }
  if (url.origin !== here.origin) return null;
  // Same page (a hash or a filter in the address): no page change to animate.
  if (url.pathname === here.pathname) return null;
  return url.pathname + url.search + url.hash;
}

/** `navigate(to)` inside a transition: list to detail in code (a row opens its page). */
export function navigateWithTransition(navigate: (to: string) => void, to: string): void {
  if (!canTransition()) return navigate(to);
  (document as Doc).startViewTransition!(() => {
    navigate(to);
    // Let React Router render the new page before the new state is captured.
    return new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
}

export function useLinkTransitions(): void {
  const navigate = useNavigate();
  const location = useLocation();
  const done = useRef<(() => void) | null>(null);

  // The new page has rendered: let the transition capture it.
  useLayoutEffect(() => {
    done.current?.();
    done.current = null;
  }, [location.key]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!canTransition()) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      const to = transitionTarget(a, e, window.location);
      if (!to) return;
      // React Router's Link skips its own navigation when the click is already handled.
      e.preventDefault();
      (document as Doc).startViewTransition!(
        () =>
          new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 400); // a slow lazy page: finish anyway
            done.current = () => {
              clearTimeout(timer);
              resolve();
            };
            navigate(to);
          }),
      );
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [navigate]);
}
