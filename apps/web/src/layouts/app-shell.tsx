/**
 * The admin app's frame (W3, UI round 3): sidebar on computers, an icon rail on tablets (SHL5),
 * a header and four tabs plus More on phones (SHL2), and a side rail on phones held sideways
 * (TAB2). Also hosts the overlays every page shares: the command bar, the account menu, the
 * shortcuts sheet, the manager tour and "Customize menu".
 */
import { CompanyMark } from "@/features/company/company";
import { Fragment, Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, Outlet, useLocation, useNavigate, useNavigationType } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, Menu, Pin, Search } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PullToRefresh } from "@/components/ui/pull-to-refresh";
import { useLinkTransitions } from "@/lib/view-transition";
import { useMe } from "@/lib/auth";
import { useWords } from "@/lib/words";
import { useSignOut } from "@/lib/sign-out";
import { setTitleCount, usePageTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";
import { hoverFill, navGroupLabel, navItem, sidebarSurface, typeCaption } from "@/components/ui/pro";
import { NotificationBell } from "@/features/notifications/bell";
import { CommandPalette, SearchButton, useCommandPaletteShortcut } from "@/features/admin-tools/command-palette";
import { usePaletteExtras } from "@/features/admin-tools/palette-extras";
import { HelpButton, HelpProvider } from "@/features/help/help-drawer";
import { ErrorBoundary } from "@/features/platform/error-boundary";
import { ConnectionStatus, UpdatePrompt } from "@/features/platform/status";
import { ShortcutsSheet, useGlobalShortcuts } from "@/features/platform/shortcuts";
import { AdminTour } from "@/features/platform/admin-tour";
import { usePageViews, useRoleUsage } from "@/features/follow-up/usage";
import { foldLessUsed, isMenuActive, isNavActive, menuCount, menuEntryFor, menuLabel, menuShort, navFor, navItemFor, navPages, phoneTabs, withWords, type NavGroup, type NavItem } from "@/routes/nav";
import { prefetchProps } from "@/routes/prefetch";
import { RETURN_TO, useReturnTo } from "@/routes/login";
import { AccountMenu, Avatar, useStartChoice } from "./account-menu";
import { CustomizeNav } from "./customize-nav";
import { MenuSections, SidebarSections } from "./menu-sections";
import { PageChromeContext } from "./page-chrome";
import { ChatCount, SidebarChats } from "./sidebar-chats";
import { useChatUnread } from "@/features/chat/api";
import { COUNT_WORDS, useNavCounts, type NavCounts } from "./nav-counts";
import { addRecent, rememberFilters, setNavPrefsUser, toggleCollapsed, useNavPrefs } from "./nav-prefs";
import { onShellOpen } from "./shell-events";
import { PinnedRecordLink } from "@/features/ease/records";
import { ReportProblemDialog } from "@/features/ease/report-problem";
import { useTimeStyleSync } from "@/features/tunables/api";

/** First-run setup's strip above step pages (docs/adr/0072): only companies setting up download it. */
const SetupStrip = lazy(() => import("@/features/setup/setup-strip").then((m) => ({ default: m.SetupStrip })));

/** Moved to lib/sign-out.ts so the scribe portal doesn't download the admin shell (MOB3). */
export { useSignOut };

/** Phones held sideways (TAB2): short and wide. One string so Tailwind sees every class whole. */
const LANDSCAPE = "[@media(orientation:landscape)_and_(max-height:32rem)]";

// ---- Links -------------------------------------------------------------------------------------

/** Where a nav link goes: the page plus its remembered filters (NAV9). */
function hrefFor(item: NavItem, filters: Record<string, string>): string {
  if (item.to.includes("?")) return item.to;
  return item.to + (filters[item.to] ?? "");
}

function CountBadge({ n, what, className }: { n: number; what: string; className?: string }) {
  if (!n) return null;
  return (
    // Critique R3: hovering says what the number counts ("1 open in the next 48 hours").
    <span
      title={what ? `${n} ${what}` : undefined}
      className={cn("bg-warning/15 text-warning-foreground inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-pill px-1.5 text-xs leading-none font-medium tabular-nums", className)}
    >
      {n > 99 ? "99+" : n}
      <span className="sr-only"> {what}</span>
    </span>
  );
}

function SidebarLink({ item, count, onNavigate, pinned, tip }: { item: NavItem; count: number; onNavigate?: () => void; pinned?: boolean; tip?: boolean }) {
  const { pathname, search } = useLocation();
  const { filters } = useNavPrefs();
  // A menu entry (EVE1) is the current page on any of its section pages too; a pinned page only on its own.
  const active = pinned ? isNavActive(item, pathname, search) : isMenuActive(item, pathname, search);
  const label = pinned ? item.label : menuLabel(item);
  const to = hrefFor(item, filters);
  return (
    <Link
      to={to}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      // The rail shows icons only: the name appears as a tooltip (TitleTooltips) and is read out.
      title={tip ? label : undefined}
      {...prefetchProps(to)}
      className={cn(
        // React Bits Pro App UI nav item (docs/adr/0054); the current page keeps Roster's teal selected mark.
        navItem,
        "relative gap-stack rounded-control px-2.5 lg:h-7 pointer-coarse:h-11",
        "md:max-lg:size-10 md:max-lg:justify-center md:max-lg:px-0",
        active && "selected text-foreground dark:text-foreground",
      )}
    >
      <item.icon className={cn("size-4 shrink-0", active && "text-brand dark:text-brand")} aria-hidden />
      <span className="truncate md:max-lg:sr-only">{label}</span>
      {pinned && <Pin className="text-muted-foreground ml-auto size-3 md:max-lg:hidden" aria-label="Pinned" />}
      {count > 0 && (
        <>
          {item.id === "chat" ? (
            <ChatCount n={count} className={cn(!pinned && "ml-auto", "md:max-lg:hidden")} />
          ) : (
            <CountBadge n={count} what={item.sections?.length ? "waiting" : item.count ? COUNT_WORDS[item.count] : ""} className={cn(!pinned && "ml-auto", "md:max-lg:hidden")} />
          )}
          <span className="bg-warning ring-sidebar absolute top-1.5 right-1.5 hidden size-2 rounded-pill ring-2 md:max-lg:block" aria-hidden />
        </>
      )}
    </Link>
  );
}

function NavGroups({ groups, counts, onNavigate, collapsible = false, countOf }: { groups: NavGroup[]; counts: NavCounts; onNavigate?: () => void; collapsible?: boolean; countOf?: (i: NavItem) => number }) {
  // The collapsible list is the sidebar, whose tablet rail needs the names as tooltips.
  const tip = collapsible;
  const { collapsed, filters } = useNavPrefs();
  const { pathname, search } = useLocation();
  return (
    <>
      {groups.map((g, i) => {
        // A group with the current page in it never hides it.
        const shut = collapsible && !!g.label && collapsed.includes(g.label) && !g.items.some((it) => isMenuActive(it, pathname, search));
        const id = `nav-group-${i}`;
        return (
          <div key={g.label ?? i} role="group" aria-labelledby={g.label ? `${id}-label` : undefined} aria-label={g.label ? undefined : "Daily work"} className={cn(i > 0 && "mt-3 md:max-lg:mt-2 md:max-lg:border-t md:max-lg:pt-2")}>
            {g.label &&
              (collapsible ? (
                <button
                  type="button"
                  id={`${id}-label`}
                  aria-expanded={!shut}
                  aria-controls={id}
                  onClick={() => toggleCollapsed(g.label!)}
                  className={cn(navGroupLabel, "hover:text-neutral-900 dark:hover:text-neutral-100 flex h-6 w-full items-center justify-between rounded-control px-2.5 pt-0 pb-0 md:max-lg:hidden pointer-coarse:h-9")}
                >
                  {g.label}
                  <ChevronDown className={cn("size-3.5 transition-transform duration-fast", shut && "-rotate-90")} aria-hidden />
                </button>
              ) : (
                <div id={`${id}-label`} className={cn(navGroupLabel, "mb-1 px-2.5 pt-0 pb-0")}>
                  {g.label}
                </div>
              ))}
            <div id={id} className={cn("space-y-px", shut && "lg:hidden")}>
              {g.items.map((item) => (
                <Fragment key={item.id}>
                  <SidebarLink item={item} count={countOf ? countOf(item) : menuCount(item, counts)} onNavigate={onNavigate} tip={tip} />
                  {/* B4 (hybrid): channels and DMs under Chat, unread ones bold. */}
                  {collapsible && item.id === "chat" && <SidebarChats onNavigate={onNavigate} />}
                  {/* Design review N1: the open entry's pages, nested (computer only). */}
                  {collapsible && !!item.sections?.length && <SidebarSections entry={item} counts={counts} hrefFor={(i) => hrefFor(i, filters)} onNavigate={onNavigate} />}
                </Fragment>
              ))}
            </div>
          </div>
        );
      })}
    </>
  );
}

// ---- Sidebar -----------------------------------------------------------------------------------

/** A soft shadow at the top or bottom edge while there's more to scroll (SHL1). */
function useScrollEdges() {
  const ref = useRef<HTMLElement>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setEdges({ top: el.scrollTop > 2, bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 2 });
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
    };
  }, []);
  return [ref, edges] as const;
}

function Sidebar({ groups, settings, pinned, counts, countOf, onSearch, onAccount }: { groups: NavGroup[]; settings: NavItem | null; pinned: NavItem[]; counts: NavCounts; countOf: (i: NavItem) => number; onSearch: () => void; onAccount: () => void }) {
  const me = useMe();
  const words = useWords();
  const { pinnedRecords } = useNavPrefs();
  const [navRef, edges] = useScrollEdges();
  const first = me.name.split(/\s+/)[0] ?? me.name;
  return (
    <aside
      data-vt-static="nav"
      data-vt-scope
      className={cn(
        sidebarSurface,
        "sticky top-[var(--view-as-h,0px)] hidden h-[calc(100svh-var(--view-as-h,0px))] w-16 shrink-0 flex-col md:flex lg:w-56",
      )}
    >
      <div className="flex h-14 shrink-0 items-center justify-between pr-3 pl-5 md:max-lg:justify-center md:max-lg:px-0">
        <CompanyMark company={me.company} className="text-3xl md:max-lg:hidden" />
        <img src="/icon-192.png" alt="" aria-hidden className="hidden size-8 rounded-control md:max-lg:block" />
        <NotificationBell className="md:max-lg:hidden" />
      </div>
      <div className="px-2 pb-2 md:max-lg:flex md:max-lg:flex-col md:max-lg:items-center md:max-lg:gap-1">
        <SearchButton onClick={onSearch} />
        <NotificationBell className="hidden md:max-lg:inline-flex" />
      </div>
      <div className="relative min-h-0 flex-1">
        <nav ref={navRef} aria-label="Main" className="h-full overflow-y-auto px-2 pb-2 md:max-lg:flex md:max-lg:flex-col md:max-lg:items-center">
          {(pinned.length > 0 || pinnedRecords.length > 0) && (
            <div role="group" aria-label="Pinned" className="mb-3 space-y-px border-b pb-3 md:max-lg:mb-2 md:max-lg:pb-2">
              {pinned.map((item) => (
                <SidebarLink key={item.id} item={item} count={countOf(item)} pinned tip />
              ))}
              {pinnedRecords.map((r) => (
                <PinnedRecordLink key={`${r.kind}:${r.id}`} record={r} tip />
              ))}
            </div>
          )}
          <NavGroups groups={groups} counts={counts} countOf={countOf} collapsible />
        </nav>
        <div aria-hidden className={cn("from-white dark:from-neutral-900 pointer-events-none absolute inset-x-0 top-0 h-4 bg-gradient-to-b to-transparent transition-opacity duration-fast", edges.top ? "opacity-100" : "opacity-0")} />
        <div
          aria-hidden
          className={cn(
            "from-white dark:from-neutral-900 pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t to-transparent transition-opacity duration-fast",
            edges.bottom ? "opacity-100" : "opacity-0",
          )}
        />
        {edges.bottom && <div aria-hidden className="border-neutral-900/8 dark:border-neutral-100/8 absolute inset-x-0 bottom-0 border-b shadow-[0_-6px_12px_-6px_oklch(0%_0_0/0.15)]" />}
      </div>
      {/* Settings and the account sit in their own bordered area, apart from the scrolling list (SHL18). */}
      <div className="border-neutral-900/8 dark:border-neutral-100/8 shrink-0 space-y-1 border-t p-2 md:max-lg:flex md:max-lg:flex-col md:max-lg:items-center">
        {settings && <SidebarLink item={settings} count={0} tip />}
        <button
          type="button"
          onClick={onAccount}
          aria-haspopup="dialog"
          title={`${me.name}, ${me.email}`}
          className={cn(hoverFill, "flex w-full items-center gap-stack rounded-control p-1.5 text-left md:max-lg:w-auto md:max-lg:p-1")}
        >
          <Avatar name={me.name} />
          <span className="min-w-0 flex-1 md:max-lg:sr-only">
            <span className="block truncate text-sm font-medium">{first}</span>
            <span className="text-muted-foreground block truncate text-xs">{me.roleName ?? words.role(me.role)}</span>
          </span>
          <span className="sr-only">, your account and sign out</span>
        </button>
      </div>
    </aside>
  );
}

// ---- Phone ------------------------------------------------------------------------------------

/** SHL4: the phone header slides away while scrolling down and comes back when scrolling up. */
function useHideOnScroll() {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const y = window.scrollY;
        const d = y - last;
        if (Math.abs(d) < 6) return;
        setHidden(d > 0 && y > 64);
        last = y;
      });
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => {
      window.removeEventListener("scroll", on);
      cancelAnimationFrame(raf);
    };
  }, []);
  return [hidden, setHidden] as const;
}

function PhoneHeader({ title, back, onSearch, onAccount }: { title: string; back: NavItem | null; onSearch: () => void; onAccount: () => void }) {
  const me = useMe();
  const { filters } = useNavPrefs();
  const [hidden, setHidden] = useHideOnScroll();
  const { pathname } = useLocation();
  useEffect(() => setHidden(false), [pathname, setHidden]);
  return (
    <header
      data-vt-static="header"
      className={cn(
        "bg-white/95 supports-[backdrop-filter]:bg-white/80 dark:bg-neutral-900/95 dark:supports-[backdrop-filter]:bg-neutral-900/80 border-neutral-900/8 dark:border-neutral-100/8 sticky top-[var(--view-as-h,0px)] z-panel flex h-14 items-center gap-stack border-b scroll-line px-2 pt-[env(safe-area-inset-top)] backdrop-blur transition-transform duration-base ease-standard md:hidden",
        `${LANDSCAPE}:hidden`,
        hidden && "-translate-y-full",
      )}
    >
      {back ? (
        <Button variant="ghost" size="icon-sm" asChild>
          <Link to={hrefFor(back, filters)} aria-label={`Back to ${back.label}`}>
            <ChevronLeft />
          </Link>
        </Button>
      ) : (
        <img src="/icon-192.png" alt="Roster" className="ml-2 size-7 rounded-control" />
      )}
      {/* SHL3: which page you're on, even under More. Not a heading: the page has its own h1. */}
      <p className="min-w-0 flex-1 truncate text-base font-semibold" aria-hidden>
        {title}
      </p>
      <HelpButton />
      <Button variant="ghost" size="icon-sm" aria-label="Search or ask" onClick={onSearch}>
        <Search />
      </Button>
      <NotificationBell />
      <button type="button" onClick={onAccount} aria-haspopup="dialog" className="rounded-pill p-1.5">
        {/* Text, not aria-label: axe flags a label that doesn't contain the visible initials. */}
        <span className="sr-only">{me.name}, your account and sign out</span>
        <Avatar name={me.name} />
      </button>
    </header>
  );
}

function TabLink({ item, count, others }: { item: NavItem; count: number; others: NavItem[] }) {
  const { pathname, search } = useLocation();
  const { filters } = useNavPrefs();
  // A tab for a menu entry also lights up on its section pages, unless one of those has its own tab.
  const active = isNavActive(item, pathname, search) || (isMenuActive(item, pathname, search) && !others.some((o) => isNavActive(o, pathname, search)));
  const to = hrefFor(item, filters);
  return (
    <Link
      to={to}
      aria-current={active ? "page" : undefined}
      {...prefetchProps(to)}
      className={cn(
        typeCaption,
        "text-neutral-900/66 dark:text-neutral-100/66 font-[450] relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5",
        `${LANDSCAPE}:min-h-12 ${LANDSCAPE}:flex-none ${LANDSCAPE}:py-1`,
        active && "text-brand dark:text-brand",
      )}
    >
      <span className={cn("relative flex h-7 w-12 items-center justify-center rounded-pill transition-colors duration-fast", active && "bg-selected")}>
        <item.icon className="size-5" aria-hidden />
        {count > 0 && (
          <span className={cn(item.id === "chat" ? "bg-brand text-brand-foreground" : "bg-warning text-card", "absolute -top-1 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-pill px-1 text-[0.625rem] leading-none font-semibold tabular-nums")}>
            {count > 9 ? "9+" : count}
          </span>
        )}
      </span>
      <span className="max-w-full truncate px-1">{menuShort(item)}</span>
      {count > 0 && <span className="sr-only">, {count} {item.id === "chat" ? "unread" : item.count ? COUNT_WORDS[item.count] : ""}</span>}
    </Link>
  );
}

function PhoneTabs({ tabs, countOf, moreActive, moreCount, onMore }: { tabs: NavItem[]; countOf: (i: NavItem) => number; moreActive: boolean; moreCount: number; onMore: () => void }) {
  return (
    <nav
      aria-label="Main"
      data-vt-static="tabbar"
      data-vt-scope
      className={cn(
        "bg-white/95 supports-[backdrop-filter]:bg-white/85 dark:bg-neutral-900/95 dark:supports-[backdrop-filter]:bg-neutral-900/85 border-neutral-900/8 dark:border-neutral-100/8 fixed inset-x-0 bottom-0 z-panel flex border-t pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden",
        // TAB2: sideways, the bar becomes a rail down the left edge.
        `${LANDSCAPE}:inset-x-auto ${LANDSCAPE}:top-0 ${LANDSCAPE}:left-0 ${LANDSCAPE}:w-18 ${LANDSCAPE}:flex-col ${LANDSCAPE}:justify-center ${LANDSCAPE}:border-t-0 ${LANDSCAPE}:border-r ${LANDSCAPE}:pb-0 ${LANDSCAPE}:pl-[env(safe-area-inset-left)]`,
      )}
    >
      {tabs.map((item) => (
        <TabLink key={item.id} item={item} count={countOf(item)} others={tabs.filter((t) => t !== item)} />
      ))}
      <button
        type="button"
        onClick={onMore}
        aria-haspopup="dialog"
        aria-current={moreActive ? "page" : undefined}
        className={cn(
          typeCaption,
        "text-neutral-900/66 dark:text-neutral-100/66 font-[450] relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5",
          `${LANDSCAPE}:min-h-12 ${LANDSCAPE}:flex-none ${LANDSCAPE}:py-1`,
          moreActive && "text-brand dark:text-brand",
        )}
      >
        <span className={cn("relative flex h-7 w-12 items-center justify-center rounded-pill", moreActive && "bg-selected")}>
          <Menu className="size-5" aria-hidden />
          {/* NAV3: something under More needs you. */}
          {moreCount > 0 && <span className="bg-warning ring-card absolute top-0 right-2 size-2.5 rounded-pill ring-2" aria-hidden />}
        </span>
        More
        {moreCount > 0 && <span className="sr-only">, {moreCount} waiting</span>}
      </button>
    </nav>
  );
}

// ---- Scroll memory (SHL15) ---------------------------------------------------------------------

const scrollKey = (key: string) => `roster.scroll.${key}`;

/**
 * Back returns to the same spot: each history entry remembers its scroll position, and Back or
 * Forward restores it once the page is tall enough (lists load a moment later). A new page starts
 * at the top. Also moves focus to the page on a new address, for keyboard and screen reader users.
 */
function useScrollMemory() {
  const location = useLocation();
  const navType = useNavigationType();
  const lastPath = useRef(location.pathname);

  // Save while scrolling.
  useEffect(() => {
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        try {
          sessionStorage.setItem(scrollKey(location.key), String(Math.round(window.scrollY)));
        } catch {
          // Storage full: Back just starts at the top.
        }
      });
    };
    window.addEventListener("scroll", on, { passive: true });
    return () => {
      window.removeEventListener("scroll", on);
      cancelAnimationFrame(raf);
    };
  }, [location.key]);

  useLayoutEffect(() => {
    const pathChanged = lastPath.current !== location.pathname;
    lastPath.current = location.pathname;
    if (pathChanged) document.getElementById("main")?.focus({ preventScroll: true });
    const saved = Number(sessionStorage.getItem(scrollKey(location.key)) ?? NaN);
    if (navType === "POP" && saved > 0) {
      // Wait for the list to be long enough, for up to 2 seconds.
      const until = Date.now() + 2000;
      let raf = 0;
      const tryRestore = () => {
        if (document.documentElement.scrollHeight - window.innerHeight >= saved - 4 || Date.now() > until) {
          window.scrollTo({ top: saved });
          return;
        }
        raf = requestAnimationFrame(tryRestore);
      };
      tryRestore();
      return () => cancelAnimationFrame(raf);
    }
    if (pathChanged) window.scrollTo({ top: 0 });
  }, [location.key, location.pathname, navType]);
}

// ---- Loading bar (MOT6) ------------------------------------------------------------------------

function PageLoading() {
  return (
    <div role="status" aria-label="Loading the page">
      <div className="bg-brand/15 fixed inset-x-0 top-0 z-toast h-0.5 overflow-hidden">
        <div className="bg-brand h-full w-1/3 animate-[roster-load_1.1s_ease-in-out_infinite] motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-60" />
      </div>
      <style>{"@keyframes roster-load{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}"}</style>
      <div className="space-y-4">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-72" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}

// ---- The shell ---------------------------------------------------------------------------------

/** Page id for the feature usage report (TRU2): the nav item's id, else the first path segment. */
export const adminPageId = (pathname: string, search: string) => navItemFor(pathname, search)?.id ?? (pathname.split("/")[1] || "calendar");

export function AppShell() {
  const me = useMe();
  const words = useWords();
  usePageViews("admin", adminPageId);
  // Settings > Schedule, "Time format" (issue #56, docs/adr/0052).
  useTimeStyleSync(true);
  setNavPrefsUser(me.userId);
  const prefs = useNavPrefs();
  const qc = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  // Only managers get this shell; Scribes get the scribe portal (portal/portal-shell.tsx).
  // Each manager sees the pages their role allows (docs/adr/0011).
  const { groups: navAllowed, settings } = navFor(me.permissions, me.flags ?? {}, words.words, !!me.noClients);
  // Every page this person can open: menu entries and the pages under them (EVE1).
  const all = navPages(navAllowed, settings);
  const tabs = phoneTabs(all, prefs.tabs);
  const pinned = prefs.pinned.map((id) => all.find((i) => i.id === id)).filter((i): i is NavItem => !!i);
  const counts = useNavCounts(me.permissions.includes("edit_directory"));
  const current = withWords(navItemFor(location.pathname, location.search), words.words);
  // EVE1: entries nobody in this role opened for a while (Settings > Team, default 30 days) go to "Less used" at the bottom.
  const used = useRoleUsage();
  const groups = foldLessUsed(navAllowed, used, new Set([...prefs.pinned, ...(current ? [current.id] : [])]));
  const entry = menuEntryFor(groups, location.pathname, location.search);
  const inMore = !tabs.some((i) => isMenuActive(i, location.pathname, location.search));
  // Things waiting under More: each kind of count once, leaving out kinds a tab already shows.
  const tabKinds = new Set(tabs.flatMap((t) => [t.count, ...(t.sections ?? []).map((s) => s.count)]));
  const moreKinds = new Set(all.filter((i) => !tabs.includes(i)).map((i) => i.count).filter((k) => k && !tabKinds.has(k)));
  const moreCount = [...moreKinds].reduce((n, k) => n + counts[k!], 0);
  // B4 (hybrid): Chat shows its unread count in the sidebar and on its phone tab, in teal.
  const chatUnread = useChatUnread(all.some((i) => i.id === "chat"));
  const countOf = useCallback((i: NavItem) => (i.id === "chat" ? chatUnread : menuCount(i, counts)), [chatUnread, counts]);

  // SHL13: "(3) Approvals, Roster" in the window title.
  useEffect(() => {
    setTitleCount(counts.approvals);
    return () => setTitleCount(0);
  }, [counts.approvals]);

  // Overlays.
  const [palette, setPalette] = useState<false | "main" | "view-as">(false);
  const [account, setAccount] = useState(false);
  const [more, setMore] = useState(false);
  const [keys, setKeys] = useState(false);
  const [tour, setTour] = useState(false);
  const [customize, setCustomize] = useState(false);
  const [report, setReport] = useState(false);
  const openPalette = useCallback(() => setPalette("main"), []);
  const openKeys = useCallback(() => setKeys(true), []);
  useEffect(
    () =>
      onShellOpen((o) => {
        if (o === "palette") setPalette("main");
        else if (o === "view-as") setPalette("view-as");
        else if (o === "shortcuts") setKeys(true);
        else if (o === "tour") setTour(true);
        else if (o === "customize-nav") setCustomize(true);
        else if (o === "account") setAccount(true);
        else if (o === "report-problem") setReport(true);
      }),
    [],
  );
  useCommandPaletteShortcut(openPalette, true);
  const allowed = useCallback((to: string) => all.some((i) => i.to === to), [all]);
  useGlobalShortcuts({ onSearch: openPalette, onHelp: openKeys, allowed });
  const extras = usePaletteExtras();

  // Start page (SHL17): once per visit, opening Roster at the Calendar's address goes to the page
  // this person chose, so the Calendar link still goes to the Calendar afterwards.
  const start = useStartChoice();
  useEffect(() => {
    const key = "roster.startPageDone";
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    // Signed out for being idle: going back to that page (below) wins over the start page.
    if (sessionStorage.getItem(RETURN_TO)) return;
    // EVE10: any page in the menu this person can open; one they can't open any more is ignored.
    const target = all.find((i) => i.id === start);
    if (start !== "calendar" && target && location.pathname === "/" && !location.search) navigate(target.to, { replace: true });
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // After an idle sign-out, signing back in returns to the page you were on (W9's login page saves it).
  useReturnTo();
  // MOT2: sidebar, tab bar and breadcrumb links change pages with a short cross-fade.
  useLinkTransitions();

  // NAV9: remember each page's filters; NAV7: remember where you've been, for the command bar.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (!(location.pathname === "/" && params.get("tab") === "patterns")) rememberFilters(location.pathname, location.search);
  }, [location.pathname, location.search]);
  const title = usePageTitle();
  useEffect(() => {
    if (title && title !== "Page not found") addRecent({ to: location.pathname + (location.pathname === "/" && new URLSearchParams(location.search).get("tab") === "patterns" ? "?tab=patterns" : ""), title });
    // Only when the page (and so its title) changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, location.pathname]);

  useScrollMemory();

  // Critique R2: the page links row goes under the page's heading when a PageHeader claims it.
  const [claims, setClaims] = useState(0);
  const claim = useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);
  const sectionsRow = useMemo(() => (entry ? <MenuSections entry={entry} counts={counts} hrefFor={(i) => hrefFor(i, prefs.filters)} /> : null), [entry, counts, prefs.filters]);
  const chrome = useMemo(() => ({ sections: sectionsRow, claim }), [sectionsRow, claim]);

  // NAV8: a detail page (a scribe's profile) gets a way back to its list.
  const parent = current && location.pathname !== current.to.split("?")[0] && !location.pathname.startsWith("/chat") ? current : null;

  return (
    <div className="flex min-h-svh">
      <a
        href="#main"
        className="bg-primary text-primary-foreground sr-only z-toast rounded-control px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>

      <Sidebar groups={groups} settings={settings} pinned={pinned} counts={counts} countOf={countOf} onSearch={openPalette} onAccount={() => setAccount(true)} />

      <div className={cn("flex min-w-0 flex-1 flex-col", `${LANDSCAPE}:pl-18`)}>
        <HelpProvider>
        <PhoneHeader title={title ?? current?.label ?? "Roster"} back={parent} onSearch={openPalette} onAccount={() => setAccount(true)} />
        <main
          id="main"
          tabIndex={-1}
          data-title-in-header
          className={cn(
            "mx-auto w-full max-w-page flex-1 p-4 has-[[data-wide]]:xl:max-w-none md:p-6 lg:p-8",
            // PHO14: the last row never sits under the phone tab bar.
            "pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-10",
            `${LANDSCAPE}:pb-6`,
          )}
        >
          <ConnectionStatus className="mb-4" />
          {parent && (
            <nav aria-label="Breadcrumb" data-vt-scope data-print="hide" className="mb-3 hidden md:block">
              <Link to={hrefFor(parent, prefs.filters)} className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm">
                <ChevronLeft className="size-4" aria-hidden />
                {parent.label}
              </Link>
            </nav>
          )}
          {entry && claims === 0 && sectionsRow}
          {me.settingUp && (
            <Suspense fallback={null}>
              <SetupStrip />
            </Suspense>
          )}
          <ErrorBoundary key={location.pathname}>
            <Suspense fallback={<PageLoading />}>
              <PageChromeContext.Provider value={chrome}>
                {/* PHO8: pull down to refresh on phones. Chat scrolls its own way, so it's left out. */}
                {location.pathname.startsWith("/chat") ? (
                  <Outlet />
                ) : (
                  <PullToRefresh onRefresh={() => qc.refetchQueries({ type: "active" })}>
                    <Outlet />
                  </PullToRefresh>
                )}
              </PageChromeContext.Provider>
            </Suspense>
          </ErrorBoundary>
        </main>
        </HelpProvider>
        <PhoneTabs tabs={tabs} countOf={countOf} moreActive={inMore} moreCount={moreCount} onMore={() => setMore(true)} />
      </div>

      <Dialog open={more} onOpenChange={setMore} dirty={false} aria-labelledby="more-title" className="md:hidden">
        <DialogHeader>
          <DialogTitle id="more-title">More pages</DialogTitle>
        </DialogHeader>
        <nav aria-label="More pages" data-vt-scope className="-mx-2">
          {(pinned.length > 0 || prefs.pinnedRecords.length > 0) && (
            <div role="group" aria-label="Pinned" className="mb-3 space-y-px border-b pb-3">
              {pinned.map((item) => (
                <SidebarLink key={item.id} item={item} count={countOf(item)} onNavigate={() => setMore(false)} pinned />
              ))}
              {prefs.pinnedRecords.map((r) => (
                <PinnedRecordLink key={`${r.kind}:${r.id}`} record={r} onNavigate={() => setMore(false)} />
              ))}
            </div>
          )}
          <NavGroups
            groups={[
              ...groups.map((g) => ({ ...g, items: g.items.filter((i) => !tabs.includes(i)) })).filter((g) => g.items.length),
              ...(settings && !tabs.includes(settings) ? [{ label: "Account", items: [settings] }] : []),
            ]}
            counts={counts}
            countOf={countOf}
            onNavigate={() => setMore(false)}
          />
        </nav>
        <Button
          variant="outline"
          onClick={() => {
            setMore(false);
            setTimeout(() => setCustomize(true), 0);
          }}
        >
          Choose your tabs
        </Button>
      </Dialog>

      <AccountMenu open={account} onOpenChange={setAccount} />
      <ReportProblemDialog open={report} onOpenChange={setReport} />
      <CustomizeNav open={customize} onOpenChange={setCustomize} groups={[...navAllowed, ...(settings ? [{ label: "Account", items: [settings] }] : [])]} />
      <CommandPalette open={palette !== false} mode={palette === "view-as" ? "view-as" : "main"} onOpenChange={(o) => setPalette(o ? "main" : false)} extras={extras} />
      <ShortcutsSheet open={keys} onOpenChange={setKeys} />
      <AdminTour userId={me.userId} forceOpen={tour} onClose={() => setTour(false)} />
      <UpdatePrompt />
    </div>
  );
}
