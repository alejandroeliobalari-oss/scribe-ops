/**
 * Pages load before you tap (PRF1): the nav starts loading a page's code on hover, focus or
 * touch-down, so it's ready when the tap ends. These are the same imports App.tsx makes lazily,
 * and the browser loads each file once, so prefetching costs nothing extra.
 * A page not listed here still works; it just loads on tap.
 */
const PAGES: Record<string, () => Promise<unknown>> = {
  "/": () => import("@/routes/admin/calendar"),
  "/today": () => import("@/routes/admin/today"),
  "/open-shifts": () => import("@/routes/admin/open-shifts"),
  "/coverage": () => import("@/routes/admin/coverage"),
  "/approvals": () => import("@/routes/admin/approvals"),
  "/tasks": () => import("@/routes/admin/tasks"),
  "/review": () => import("@/routes/admin/review"),
  "/time-off": () => import("@/routes/admin/time-off"),
  "/time-cards": () => import("@/routes/admin/time-cards"),
  "/attendance": () => import("@/routes/admin/attendance"),
  "/organization": () => import("@/routes/admin/organization"),
  "/clients": () => import("@/routes/admin/clients"),
  "/scribes": () => import("@/routes/admin/scribes"),
  "/change-requests": () => import("@/routes/admin/change-requests"),
  "/people": () => import("@/routes/admin/people"),
  "/training": () => import("@/routes/admin/training"),
  "/providers": () => import("@/routes/admin/providers"),
  "/sites": () => import("@/routes/admin/sites"),
  "/sheets": () => import("@/routes/admin/sheets"),
  "/chat": () => import("@/features/chat/chat-page"),
  "/messages": () => import("@/routes/admin/messages"),
  "/meetings": () => import("@/routes/admin/meetings"),
  "/templates": () => import("@/routes/admin/templates"),
  "/scribe-portal": () => import("@/routes/admin/scribe-portal"),
  "/metrics": () => import("@/routes/admin/metrics"),
  "/reports": () => import("@/routes/admin/reports"),
  "/activity": () => import("@/routes/admin/activity"),
  "/system": () => import("@/routes/admin/system"),
  "/import": () => import("@/routes/admin/import"),
  "/settings": () => import("@/routes/admin/settings"),
};

const started = new Set<string>();

/** Starts loading the page for a nav address ("/coverage", "/?tab=patterns"). Safe to call often. */
export function prefetchPage(to: string): void {
  const path = to.split("?")[0]!;
  if (started.has(path)) return;
  const load = PAGES[path];
  if (!load) return;
  started.add(path);
  // A failed prefetch is retried by the real navigation.
  load().catch(() => started.delete(path));
}

/** Props for a link: prefetch on hover, keyboard focus and touch-down. */
export const prefetchProps = (to: string) => ({
  onPointerEnter: () => prefetchPage(to),
  onPointerDown: () => prefetchPage(to),
  onFocus: () => prefetchPage(to),
});
