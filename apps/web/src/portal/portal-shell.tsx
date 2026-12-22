/**
 * The scribe portal (docs/adr/0009): a deliberately small, phone-first surface, kept apart
 * from the admin app so it can later become simple iOS and Android apps.
 *
 * Five tabs (PRT1): Schedule, Pick up, Chat, Requests and Me. Requests holds Time off and Time
 * card; Chat holds the Scribes directory. On phones the tabs sit in a bar at the bottom, in thumb
 * reach, like the admin app (POR1); from 640px up they sit under the header. The header keeps the
 * bell and an account menu with the person's name, so sign out is never one stray tap away
 * (PRT2, POR4). It works offline from the saved schedule (PRT19), and first-time visitors get a
 * short tour.
 */
import { Suspense, useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { prefetchProps } from "@/routes/prefetch";
import { usePageViews } from "@/features/follow-up/usage";
import { CalendarDays, ChevronDown, CircleUser, Inbox, LogOut, Megaphone, MessageCircle, MessageSquarePlus, UserRound, WifiOff } from "lucide-react";
import { useChatUnread } from "@/features/chat/api";
import { NotificationBell } from "@/features/notifications/bell";
import { PortalNotices } from "@/features/notifications/portal-notices";
import { CompanyMark } from "@/features/company/company";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { SwitchUserMenuItems } from "@/features/admin-tools/user-type-switcher";
import { Skeleton } from "@/components/ui/skeleton";
import { useLinkTransitions } from "@/lib/view-transition";
import { useSignOut } from "@/lib/sign-out";
import { useMe } from "@/lib/auth";
import { getLocale, setLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { segment, segmentedTrack } from "@/components/ui/pro";
import { useReturnTo } from "@/routes/login";
import { PortalTour } from "./tour";
import { FeedbackDialog } from "./feedback";
import { NextStepPrompts } from "./prompts";
import { reportInstalled } from "@/features/onboarding/api";
import { useWords } from "@/lib/words";

interface Tab {
  to: string;
  label: string;
  icon: typeof CalendarDays;
  /** Other paths that belong to this tab (its sub-pages). */
  also?: string[];
}

const TABS: Tab[] = [
  { to: "/", label: "Schedule", icon: CalendarDays },
  { to: "/open-shifts", label: "Pick up", icon: Megaphone },
  { to: "/chat", label: "Chat", icon: MessageCircle, also: ["/scribes"] },
  { to: "/time-off", label: "Requests", icon: Inbox, also: ["/time-card"] },
  { to: "/me", label: "Me", icon: CircleUser, also: ["/install", "/library", "/notifications"] },
];

/** Sub-pages shown as a row of links under the page's tab (PRT1). */
const SUB_NAV: Record<string, { to: string; label: string }[]> = {
  "/chat": [
    { to: "/chat", label: "Chat" },
    { to: "/scribes", label: "Scribes" },
  ],
  "/time-off": [
    { to: "/time-off", label: "Time off" },
    { to: "/time-card", label: "Time card" },
  ],
};

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

const inTab = (tab: Tab, path: string) =>
  tab.to === "/" ? path === "/" : [tab.to, ...(tab.also ?? [])].some((p) => path === p || path.startsWith(`${p}/`));

/** Page id for the feature usage report (TRU2): "schedule" for home, else the first path segment. */
export const portalPageId = (pathname: string) => pathname.split("/")[1] || "schedule";

export function PortalShell() {
  const me = useMe();
  const w = useWords();
  usePageViews("portal", portalPageId);
  const signOut = useSignOut();
  const online = useOnline();
  const unread = useChatUnread(true);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // First-week checklist and invite status (docs/adr/0042): note once when the portal runs installed.
  useEffect(() => reportInstalled(), []);
  const [feedback, setFeedback] = useState(false);
  useReturnTo();
  useLinkTransitions();
  // Roster is English only (PRT15): anyone who picked Spanish before goes back to English.
  useEffect(() => {
    if (getLocale() !== "en") setLocale("en");
  }, []);
  const tab = TABS.find((x) => inTab(x, pathname));
  // An open conversation fills the window (chat's own layout), so it goes without the sub-tabs.
  const sub = tab && !pathname.startsWith("/chat/") ? SUB_NAV[tab.to] : undefined;
  // The schedule gets two columns on a computer (PRT20); other pages stay one readable column.
  const wide = pathname === "/";

  const tabLinks = (place: "top" | "bottom") =>
    TABS.map((x) => {
      const active = inTab(x, pathname);
      const chat = x.to === "/chat" && unread > 0;
      return (
        <NavLink
          key={x.to}
          to={x.to}
          aria-current={active ? "page" : undefined}
          {...prefetchProps(x.to)}
          className={cn(
            "text-neutral-900/66 dark:text-neutral-100/66 relative flex min-w-0 flex-1 flex-col items-center justify-center font-[450] whitespace-nowrap",
            place === "bottom"
              ? "min-h-14 gap-0.5 py-1.5 text-xs"
              : "flex-row gap-inner border-b-2 border-transparent px-2 py-2.5 text-sm",
            active && (place === "bottom" ? "text-brand dark:text-brand" : "border-brand text-foreground dark:text-foreground"),
          )}
        >
          <span className="relative">
            <x.icon className={place === "bottom" ? "size-5" : "size-4"} aria-hidden />
            {chat && (
              <span aria-hidden className="bg-brand text-brand-foreground absolute -top-1.5 -right-2.5 min-w-4 rounded-pill px-1 text-center text-xs leading-4 font-semibold tabular-nums">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </span>
          {/* At the largest phone text sizes five labels don't fit: they shorten rather than push the page sideways. */}
          <span className="max-w-full truncate px-0.5">{x.label}</span>
          {chat && <span className="sr-only">, {unread} unread</span>}
        </NavLink>
      );
    });

  return (
    <div className="flex min-h-svh flex-col">
      <header data-vt-static="header" className="bg-white/95 supports-[backdrop-filter]:bg-white/80 dark:bg-neutral-900/95 dark:supports-[backdrop-filter]:bg-neutral-900/80 border-neutral-900/8 dark:border-neutral-100/8 sticky top-0 z-panel border-b scroll-line pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className={cn("mx-auto flex min-h-14 flex-wrap items-center justify-between gap-x-stack px-4", wide ? "max-w-form lg:max-w-page" : "max-w-form")}>
          <CompanyMark company={me.company} className="text-2xl" />
          <div className="flex min-w-0 items-center gap-inner">
            <div className="flex items-center">
              <NotificationBell />
              {/* PRT2: the bell says what it is. Tapping the word opens it too. */}
              <span
                aria-hidden
                className="text-muted-foreground -ml-1 hidden cursor-pointer pr-1 text-sm min-[360px]:inline"
                onClick={(e) => e.currentTarget.parentElement?.querySelector("button")?.click()}
              >
                Alerts
              </span>
            </div>
            <Menu
              label={`Account: ${me.name}`}
              triggerClassName="max-w-[min(11rem,45vw)] border-transparent px-2"
              trigger={
                <>
                  <UserRound className="size-4 shrink-0" aria-hidden />
                  <span className="truncate">{me.name.split(" ")[0]}</span>
                  <ChevronDown className="size-3.5 shrink-0 opacity-70" aria-hidden />
                </>
              }
            >
              <MenuLabel>
                <span className="text-foreground block truncate text-sm">{me.name}</span>
                <span className="block truncate font-normal">{me.email}</span>
              </MenuLabel>
              <MenuSeparator />
              <MenuItem icon={CircleUser} onSelect={() => navigate("/me")}>
                Me
              </MenuItem>
              <MenuItem icon={MessageSquarePlus} onSelect={() => setFeedback(true)}>
                Send feedback
              </MenuItem>
              <SwitchUserMenuItems />
              <MenuSeparator />
              <MenuItem icon={LogOut} onSelect={signOut}>
                Sign out
              </MenuItem>
            </Menu>
          </div>
        </div>
        <nav aria-label="Main" data-vt-scope className="mx-auto hidden max-w-form sm:flex">
          {tabLinks("top")}
        </nav>
        {!online && (
          <div role="status" className="bg-muted text-muted-foreground flex items-center justify-center gap-stack px-4 py-1.5 text-xs">
            <WifiOff className="size-3.5" aria-hidden />
            You're offline. Your schedule is the saved copy.
          </div>
        )}
      </header>
      <main
        id="main"
        // The page switch (Chat | Scribes, Time off | Time card) names the page on phones, so the page's own
        // h1 is for screen readers only there, as under the admin top bar (index.css).
        data-title-in-header={sub ? "" : undefined}
        className={cn(
          "mx-auto w-full flex-1 p-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] sm:pb-[calc(2rem+env(safe-area-inset-bottom))]",
          wide ? "max-w-form lg:max-w-page" : "max-w-form",
        )}
      >
        {sub && (
          <nav aria-label={`${tab!.label} pages`} data-vt-scope data-print="hide" className={cn(segmentedTrack, "mb-4 flex w-full gap-0.5 sm:inline-flex sm:w-auto")}>
            {sub.map((s) => (
              <NavLink
                key={s.to}
                to={s.to}
                end
                {...prefetchProps(s.to)}
                className={({ isActive }) =>
                  cn(
                    // React Bits Pro App UI segmented control (docs/adr/0054), drawn like the kit's segmented
                    // tabs: grey track, white thumb on the current page (design review P2, DoorDash, Deliveroo).
                    segment,
                    "min-h-8 flex-1 px-4 pointer-coarse:min-h-11 sm:flex-none",
                    isActive && "bg-white text-neutral-900 shadow-[0_1px_2px_rgb(0_0_0/0.1)] dark:bg-neutral-800 dark:text-neutral-100",
                  )
                }
              >
                {s.to === "/scribes" ? w.Workers : s.label}
              </NavLink>
            ))}
          </nav>
        )}
        <PortalNotices />
        <NextStepPrompts />
        <Suspense fallback={<Skeleton className="h-40" />}>
          <Outlet />
        </Suspense>
      </main>
      {/* POR1: the tab bar at the bottom on phones, in thumb reach. */}
      <nav
        aria-label="Main"
        data-vt-static="tabbar"
        data-vt-scope
        className="bg-white/95 supports-[backdrop-filter]:bg-white/85 dark:bg-neutral-900/95 dark:supports-[backdrop-filter]:bg-neutral-900/85 border-neutral-900/8 dark:border-neutral-100/8 fixed inset-x-0 bottom-0 z-tabbar flex border-t pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden"
      >
        {tabLinks("bottom")}
      </nav>
      <FeedbackDialog open={feedback} onOpenChange={setFeedback} />
      <PortalTour />
    </div>
  );
}
