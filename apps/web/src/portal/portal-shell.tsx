/**
 * The scribe portal (docs/adr/0009): a deliberately small, phone-first surface, kept apart
 * from the admin app so it can later become simple iOS and Android apps. Tabs: schedule,
 * pick up, chat (docs/adr/0024, flag), time off, time card (docs/adr/0018), scribes (docs/adr/0023, flag) and me. Text goes through t() (POR6); it works offline from the service
 * worker's copy of the schedule (MOB2), and first-time visitors get a short tour (POR12).
 */
import { Suspense, useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router";
import { CalendarDays, CalendarX, CircleUser, Clock, LogOut, Megaphone, MessageCircle, Users, WifiOff } from "lucide-react";
import { useChatUnread } from "@/features/chat/api";
import type { FeatureFlagKey } from "@scribe-ops/shared";
import { useFlag } from "@/lib/flags";
import { NotificationBell } from "@/features/notifications/bell";
import { PortalNotices } from "@/features/notifications/portal-notices";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useSignOut } from "@/lib/sign-out";
import { useMe } from "@/lib/auth";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { PortalTour } from "./tour";
import { FeedbackButton } from "./feedback";

const TABS: { to: string; label: string; icon: typeof CalendarDays; flag?: FeatureFlagKey }[] = [
  { to: "/", label: "Schedule", icon: CalendarDays },
  { to: "/open-shifts", label: "Pick up", icon: Megaphone },
  { to: "/chat", label: "Chat", icon: MessageCircle, flag: "chat" },
  { to: "/time-off", label: "Time off", icon: CalendarX },
  { to: "/time-card", label: "Time card", icon: Clock },
  { to: "/scribes", label: "Scribes", icon: Users, flag: "scribe_profiles" },
  { to: "/me", label: "Me", icon: CircleUser },
];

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

export function PortalShell() {
  const me = useMe();
  const signOut = useSignOut();
  const t = useT();
  const online = useOnline();
  const directoryOn = useFlag("scribe_profiles");
  const chatOn = useFlag("chat");
  const unread = useChatUnread(chatOn);
  const tabs = TABS.filter((tab) => !tab.flag || (tab.flag === "scribe_profiles" && directoryOn) || (tab.flag === "chat" && chatOn));
  return (
    <div className="flex min-h-svh flex-col">
      <header className="bg-card/95 supports-[backdrop-filter]:bg-card/80 sticky top-0 z-panel border-b pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex min-h-14 max-w-form flex-wrap items-center justify-between gap-x-stack px-4">
          <BrandMark className="text-2xl" />
          {/* gap-1 so the bell, feedback and sign-out buttons still fit at the largest phone text size. */}
          <div className="flex min-w-0 items-center gap-inner">
            <span className="text-muted-foreground mr-1 truncate text-sm">{me.name}</span>
            <NotificationBell />
            <FeedbackButton />
            <Button variant="ghost" size="icon-sm" onClick={signOut} aria-label={t("Sign out")} title={t("Sign out")}>
              <LogOut />
            </Button>
          </div>
        </div>
        <nav aria-label={t("Main")} className="mx-auto flex max-w-form overflow-x-auto px-2 [scrollbar-width:none]">
          {tabs.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.to === "/"}
              className={({ isActive }) =>
                cn(
                  "text-muted-foreground flex flex-[1_0_auto] flex-col items-center justify-center gap-0.5 border-b-2 px-1 border-transparent py-2 text-xs font-medium whitespace-nowrap sm:flex-row sm:gap-inner sm:py-2.5 sm:text-sm",
                  isActive && "border-primary text-foreground",
                )
              }
            >
              <span className="relative">
                <tab.icon className="size-4" aria-hidden />
                {tab.to === "/chat" && unread > 0 && (
                  <span aria-hidden className="bg-primary text-primary-foreground absolute -top-1.5 -right-2.5 min-w-4 rounded-pill px-1 text-center text-xs leading-4 font-semibold tabular-nums">
                    {unread > 99 ? "99+" : unread}
                  </span>
                )}
              </span>{" "}
              {t(tab.label)}
              {tab.to === "/chat" && unread > 0 && <span className="sr-only">{t("{n} unread", { n: unread })}</span>}
            </NavLink>
          ))}
        </nav>
        {!online && (
          <div role="status" className="bg-muted text-muted-foreground flex items-center justify-center gap-stack px-4 py-1.5 text-xs">
            <WifiOff className="size-3.5" aria-hidden />
            {t("You're offline. Showing your schedule as it was last loaded.")}
          </div>
        )}
      </header>
      <main id="main" className="mx-auto w-full max-w-form flex-1 p-4 pb-[calc(2rem+env(safe-area-inset-bottom))]">
        <PortalNotices />
        <Suspense fallback={<Skeleton className="h-40" />}>
          <Outlet />
        </Suspense>
      </main>
      <PortalTour />
    </div>
  );
}
