/**
 * Pages load before you tap (PRF1): the nav starts loading a page's code on hover, focus or
 * touch-down, so it's ready when the tap ends. At start-up the page being opened loads alongside
 * the sign-in check, and once the first page is up the main tabs load in idle time, so the next
 * tap renders at once (lib/lazy-page.ts). A page not listed here still works; it loads on tap.
 */
import { isOutsideLogin, type Role } from "@scribe-ops/shared";
import * as P from "@/routes/pages";

type Page = { preload: () => Promise<unknown> };
const ADMIN: Record<string, Page> = {
  "/": P.CalendarPage,
  "/today": P.TodayPage,
  "/coverage": P.CoveragePage,
  "/approvals": P.ApprovalsPage,
  "/tasks": P.TasksPage,
  "/tasks/rules": P.TaskRulesPage,
  "/review": P.ReviewPage,
  "/time-off": P.TimeOffPage,
  "/time-cards": P.TimeCardsPage,
  "/attendance": P.AttendancePage,
  "/organization": P.OrganizationPage,
  "/clients": P.ClientsPage,
  "/scribes": P.ScribesPage,
  "/change-requests": P.ChangeRequestsPage,
  "/people": P.PeoplePage,
  "/training": P.TrainingPage,
  "/providers": P.ProvidersPage,
  "/sites": P.SitesPage,
  "/sheets": P.SheetsPage,
  "/chat": P.ChatPage,
  "/messages": P.MessagesPage,
  "/meetings": P.MeetingsPage,
  "/templates": P.TemplatesPage,
  "/scribe-portal": P.ScribePortalAdminPage,
  "/metrics": P.MetricsPage,
  "/leadership": P.LeadershipPage,
  "/reports": P.ReportsPage,
  "/activity": P.ActivityPage,
  "/system": P.SystemPage,
  "/system/components": P.ComponentsPage,
  "/import": P.ImportPage,
  "/settings": P.SettingsPage,
  "/share": P.SharePage,
};
/** Pages under a list (a Scribe's profile, a Client). */
const ADMIN_PREFIX: [string, Page][] = [
  ["/scribes/", P.ScribeProfilePage],
  ["/chat/", P.ChatPage],
  ["/clients/", P.ClientPage],
];
const PORTAL: Record<string, Page> = {
  "/": P.PortalSchedulePage,
  "/open-shifts": P.PortalPickupPage,
  "/time-off": P.PortalTimeOffPage,
  "/time-card": P.PortalTimeCardPage,
  "/me": P.PortalMePage,
  "/chat": P.ChatPage,
  "/scribes": P.PortalDirectoryPage,
  "/install": P.PortalInstallPage,
  "/notifications": P.PortalNotificationsPage,
  "/library": P.PortalLibraryPage,
};
/** The phone tabs and the most used pages: loaded in idle time after the first page is up. */
const ADMIN_LIKELY = ["/today", "/", "/approvals", "/coverage", "/tasks", "/scribes", "/time-off"];
const PORTAL_LIKELY = ["/", "/open-shifts", "/chat", "/time-off", "/me"];

let role: Role | null = null;
const isPortal = () => role === "scribe";

function pageFor(path: string): Page | undefined {
  const clean = path.split(/[?#]/)[0]!.replace(/(.)\/$/, "$1");
  if (isPortal()) return PORTAL[clean] ?? (clean.startsWith("/chat/") ? P.ChatPage : clean.startsWith("/library/") ? P.PortalLibraryDocPage : undefined);
  return ADMIN[clean] ?? ADMIN_PREFIX.find(([p]) => clean.startsWith(p))?.[1];
}

/** Starts loading the page for a nav address ("/coverage", "/?tab=patterns"). Safe to call often. */
export function prefetchPage(to: string): void {
  if (!role || isOutsideLogin(role)) return;
  // A failed prefetch is retried by the real navigation.
  pageFor(to)?.preload().catch(() => undefined);
}

/** Props for a link: prefetch on hover, keyboard focus and touch-down. */
export const prefetchProps = (to: string) => ({
  onPointerEnter: () => prefetchPage(to),
  onPointerDown: () => prefetchPage(to),
  onFocus: () => prefetchPage(to),
});

/**
 * Start-up: load the shell and the page at this address now, alongside the sign-in check, so the
 * first screen doesn't wait for one file after another. Called with the saved "me" (PRF3) before
 * the first render, and again with the confirmed one.
 */
export function preloadForStart(who: Role | undefined, path: string): void {
  if (!who) return;
  role = who;
  if (who === "provider") return void P.ProviderShell.preload().catch(() => undefined);
  const shell = who === "client" ? P.ClientShell : who === "scribe" ? P.PortalShell : P.AppShell;
  shell.preload().catch(() => undefined);
  if (path.startsWith("/business-review/")) P.BusinessReviewPage.preload().catch(() => undefined);
  else prefetchPage(path);
}

let idleStarted = false;
/** After the first page is up: load the main tabs in idle time (not on Data Saver). */
export function preloadLikelyPages(): void {
  if (idleStarted || !role || isOutsideLogin(role)) return;
  idleStarted = true;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  const queue = [...(isPortal() ? PORTAL_LIKELY : ADMIN_LIKELY)];
  const idle = (cb: () => void) => ("requestIdleCallback" in window ? window.requestIdleCallback(cb, { timeout: 4000 }) : setTimeout(cb, 1500));
  const next = () => {
    const path = queue.shift();
    if (!path) return;
    const page = pageFor(path);
    void (page ? page.preload().catch(() => undefined) : Promise.resolve()).then(() => idle(next));
  };
  // Give the first page's own requests a head start.
  setTimeout(() => idle(next), 1500);
}
