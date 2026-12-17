import { clearOfflineData } from "@/lib/sw-register";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { LogOut, Menu, Search } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMe } from "@/lib/auth";
import { post } from "@/lib/api";
import { NotificationBell } from "@/features/notifications/bell";
import { cn } from "@/lib/utils";
import { navFor, type NavGroup, type NavItem } from "@/routes/nav";
import { ROLE_LABELS } from "@scribe-ops/shared";
import { ReviewBadge, ReviewDot } from "@/components/assistant/review-badge";
import { CommandPalette, SearchButton, useCommandPaletteShortcut } from "@/features/admin-tools/command-palette";
import { usePaletteExtras } from "@/features/admin-tools/palette-extras";
import { useFlag } from "@/lib/flags";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("bg-primary/10 text-primary inline-flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold", className)}
    >
      {initials(name)}
    </span>
  );
}

export function useSignOut() {
  const qc = useQueryClient();
  return async () => {
    await post("/auth/logout").catch(() => undefined);
    await clearOfflineData();
    // Drop every cached list so the next person on this device sees nothing of the last one's data.
    // (Keep the ["me"] query itself: clearing it detaches the App's observer, which then never sees the sign-out.)
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
    qc.setQueryData(["me"], null);
  };
}

function SidebarLink({ item, isAdmin, onNavigate }: { item: NavItem; isAdmin: boolean; onNavigate?: () => void }) {
  return (
    <NavLink
      to={item.to}
      end={item.to === "/"}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          "text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm outline-none focus-visible:ring-[3px] md:h-8",
          isActive && "bg-sidebar-accent text-foreground font-medium hover:bg-sidebar-accent",
        )
      }
    >
      <item.icon className="size-4 shrink-0" aria-hidden />
      <span className="truncate">{item.label}</span>
      {item.to === "/review" && isAdmin && <ReviewBadge />}
    </NavLink>
  );
}

function NavGroups({ groups, isAdmin, onNavigate }: { groups: NavGroup[]; isAdmin: boolean; onNavigate?: () => void }) {
  return (
    <>
      {groups.map((g, i) => (
        <div key={g.label ?? i} role="group" aria-label={g.label} className={cn(i > 0 && "mt-4")}>
          {g.label && <div className="text-muted-foreground mb-1 px-2.5 text-xs">{g.label}</div>}
          <div className="space-y-0.5">
            {g.items.map((item) => (
              <SidebarLink key={item.to} item={item} isAdmin={isAdmin} onNavigate={onNavigate} />
            ))}
          </div>
        </div>
      ))}
    </>
  );
}

/** Sidebar on desktop, a tab bar with a "More" sheet on phones. */
export function AppShell() {
  const me = useMe();
  // Only managers get this shell; Scribes get the scribe portal (portal/portal-shell.tsx).
  // Each manager sees the pages their role allows (docs/adr/0011).
  const isAdmin = true;
  const { groups, settings } = navFor(me.permissions, me.flags ?? {});
  const all = [...groups.flatMap((g) => g.items), ...(settings ? [settings] : [])];
  const primary = all.filter((i) => i.primary);
  const signOut = useSignOut();
  const [sheet, setSheet] = useState(false);
  const location = useLocation();
  // Search and command palette (workstream 8).
  const paletteOn = useFlag("admin_search");
  const [palette, setPalette] = useState(false);
  const openPalette = useCallback(() => setPalette(true), []);
  useCommandPaletteShortcut(openPalette, paletteOn);
  const extras = usePaletteExtras();
  // The current page is under "More" when it isn't in the tab bar.
  const inMore = !primary.some((i) => (i.to === "/" ? location.pathname === "/" : location.pathname.startsWith(i.to)));

  // Start page (MET1, docs/adr/0031): a manager who chose Today lands there when Roster opens,
  // once per visit, so the Calendar link still goes to the Calendar afterwards.
  const navigate = useNavigate();
  useEffect(() => {
    const key = "roster.startPageDone";
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    if (me.startPage === "today" && location.pathname === "/" && !location.search) navigate("/today", { replace: true });
    // Only on first load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Move focus to the page on navigation so keyboard and screen reader users start at the new content.
  useEffect(() => {
    document.getElementById("main")?.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  return (
    <div className="flex min-h-svh">
      <a
        href="#main"
        className="bg-primary text-primary-foreground sr-only z-50 rounded-md px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>

      <aside className="bg-sidebar border-sidebar-border sticky top-[var(--view-as-h,0px)] hidden h-[calc(100svh-var(--view-as-h,0px))] w-56 shrink-0 flex-col border-r md:flex">
        <div className="flex h-16 shrink-0 items-center justify-between pr-3 pl-5">
          <BrandMark className="text-[1.75rem]" />
          <NotificationBell />
        </div>
        <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 pb-2">
          {paletteOn && <SearchButton onClick={openPalette} />}
          <NavGroups groups={groups} isAdmin={isAdmin} />
        </nav>
        {settings && (
          <div className="px-2 pb-2">
            <SidebarLink item={settings} isAdmin />
          </div>
        )}
        <div className="border-sidebar-border flex items-center gap-2.5 border-t p-3">
          <Avatar name={me.name} />
          <div className="min-w-0 flex-1 text-sm">
            <div className="truncate font-medium">{me.name}</div>
            <div className="text-muted-foreground truncate text-xs" title={me.email}>{ROLE_LABELS[me.role]}</div>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={signOut} aria-label="Sign out" title="Sign out">
            <LogOut />
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-card/95 supports-[backdrop-filter]:bg-card/80 sticky top-0 z-30 flex h-14 items-center justify-between border-b px-4 pt-[env(safe-area-inset-top)] backdrop-blur md:hidden">
          <BrandMark className="text-2xl" />
          <div className="flex items-center gap-2">
          {paletteOn && (
            <Button variant="ghost" size="icon-sm" aria-label="Search" onClick={openPalette}>
              <Search />
            </Button>
          )}
          <NotificationBell />
          <button
            type="button"
            onClick={() => setSheet(true)}
            className="focus-visible:ring-ring/50 rounded-full outline-none focus-visible:ring-[3px]"
          >
            {/* Text, not aria-label: axe flags a label that doesn't contain the visible initials. */}
            <span className="sr-only">Account and sign out</span>
            <Avatar name={me.name} />
          </button>
          </div>
        </header>
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl flex-1 p-4 has-[[data-wide]]:xl:max-w-[96rem] pb-[calc(5rem+env(safe-area-inset-bottom))] outline-none md:p-8 md:pb-10"
        >
          <Suspense
            fallback={
              <div className="space-y-4">
                <Skeleton className="h-7 w-40" />
                <Skeleton className="h-4 w-72" />
                <Skeleton className="h-64" />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </main>
        <nav
          aria-label="Main"
          className="bg-card/95 supports-[backdrop-filter]:bg-card/85 fixed inset-x-0 bottom-0 z-30 flex border-t pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        >
          {primary.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                cn(
                  "text-muted-foreground relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[0.6875rem] font-medium",
                  isActive && "text-primary",
                )
              }
            >
              <span className="relative">
                <item.icon className="size-5" aria-hidden />
                {item.to === "/review" && isAdmin && <ReviewDot />}
              </span>
              <span className="max-w-full truncate px-1">{item.short ?? item.label}</span>
            </NavLink>
          ))}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setSheet(true)}
              aria-haspopup="dialog"
              className={cn(
                "text-muted-foreground flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[0.6875rem] font-medium",
                inMore && "text-primary",
              )}
            >
              <Menu className="size-5" aria-hidden />
              More
            </button>
          )}
        </nav>
      </div>

      <Dialog open={sheet} onOpenChange={setSheet} aria-labelledby="more-title" className="md:hidden">
        <DialogHeader>
          <DialogTitle id="more-title" className="sr-only">Menu</DialogTitle>
          <div className="flex items-center gap-3">
            <Avatar name={me.name} className="size-10 text-sm" />
            <div className="min-w-0">
              <div className="truncate font-medium">{me.name}</div>
              <div className="text-muted-foreground truncate text-sm">{ROLE_LABELS[me.role]} · {me.email}</div>
            </div>
          </div>
        </DialogHeader>
        {isAdmin && (
          <nav aria-label="More pages" className="-mx-2">
            <NavGroups
              groups={[...groups.slice(1), ...(settings ? [{ label: "Account", items: [settings] }] : [])]}
              isAdmin
              onNavigate={() => setSheet(false)}
            />
          </nav>
        )}
        <Button variant="outline" onClick={signOut}>
          <LogOut /> Sign out
        </Button>
      </Dialog>
      {paletteOn && <CommandPalette open={palette} onOpenChange={setPalette} extras={extras} />}
    </div>
  );
}
