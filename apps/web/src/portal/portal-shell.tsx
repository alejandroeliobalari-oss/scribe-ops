/**
 * The scribe portal (docs/adr/0009): a deliberately small, phone-first surface with two
 * screens, kept apart from the admin app so it can later become simple iOS and Android apps.
 */
import { Suspense } from "react";
import { NavLink, Outlet } from "react-router";
import { CalendarDays, CalendarX, LogOut, Megaphone } from "lucide-react";
import { NotificationBell } from "@/features/notifications/bell";
import { PortalNotices } from "@/features/notifications/portal-notices";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useSignOut } from "@/layouts/app-shell";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/utils";

const TABS = [
  { to: "/", label: "Schedule", icon: CalendarDays },
  { to: "/open-shifts", label: "Pick up", icon: Megaphone },
  { to: "/time-off", label: "Time off", icon: CalendarX },
];

export function PortalShell() {
  const me = useMe();
  const signOut = useSignOut();
  return (
    <div className="flex min-h-svh flex-col">
      <header className="bg-card/95 supports-[backdrop-filter]:bg-card/80 sticky top-0 z-30 border-b pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex h-14 max-w-xl items-center justify-between px-4">
          <BrandMark className="text-2xl" />
          <div className="flex min-w-0 items-center gap-2">
            <span className="text-muted-foreground truncate text-sm">{me.name}</span>
            <NotificationBell />
            <Button variant="ghost" size="icon-sm" onClick={signOut} aria-label="Sign out" title="Sign out">
              <LogOut />
            </Button>
          </div>
        </div>
        <nav aria-label="Main" className="mx-auto flex max-w-xl px-2">
          {TABS.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.to === "/"}
              className={({ isActive }) =>
                cn(
                  "text-muted-foreground flex flex-1 items-center justify-center gap-1.5 border-b-2 border-transparent py-2.5 text-sm font-medium",
                  isActive && "border-primary text-foreground",
                )
              }
            >
              <t.icon className="size-4" aria-hidden /> {t.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main id="main" className="mx-auto w-full max-w-xl flex-1 p-4 pb-[calc(2rem+env(safe-area-inset-bottom))]">
        <PortalNotices />
        <Suspense fallback={<Skeleton className="h-40" />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
