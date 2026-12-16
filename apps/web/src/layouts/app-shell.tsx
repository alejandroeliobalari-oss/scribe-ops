import { NavLink, Outlet } from "react-router";
import { LogOut } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { BrandMark } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { post } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ADMIN_NAV, SCRIBE_NAV } from "@/routes/nav";
import { ReviewBadge } from "@/components/assistant/review-badge";

/** Sidebar on desktop, bottom tab bar on phones (Android wrapper). */
export function AppShell() {
  const me = useMe();
  const qc = useQueryClient();
  const nav = me.role === "admin" ? ADMIN_NAV : SCRIBE_NAV;
  const logout = async () => {
    await post("/auth/logout");
    qc.setQueryData(["me"], null);
  };

  return (
    <div className="flex min-h-svh">
      <aside className="bg-sidebar border-sidebar-border hidden w-56 shrink-0 flex-col border-r md:flex">
        <div className="flex h-12 items-center border-b px-4">
          <BrandMark />
        </div>
        <nav className="flex-1 space-y-0.5 p-2">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                cn(
                  "text-muted-foreground hover:bg-accent hover:text-foreground flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm",
                  isActive && "bg-sidebar-accent text-foreground font-medium",
                )
              }
            >
              <item.icon className="size-4" />
              {item.label}
              {item.to === "/review" && me.role === "admin" && <ReviewBadge />}
            </NavLink>
          ))}
        </nav>
        <div className="border-t p-3 text-sm">
          <div className="truncate font-medium">{me.name}</div>
          <div className="text-muted-foreground truncate text-xs">{me.email}</div>
          <Button variant="ghost" size="sm" className="mt-2 w-full justify-start" onClick={logout}>
            <LogOut /> Sign out
          </Button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-card flex h-12 items-center justify-between border-b px-4 md:hidden">
          <BrandMark />
          <Button variant="ghost" size="icon" onClick={logout} aria-label="Sign out">
            <LogOut />
          </Button>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 pb-20 md:p-6">
          <Outlet />
        </main>
        <nav className="bg-card fixed inset-x-0 bottom-0 flex overflow-x-auto border-t pb-[env(safe-area-inset-bottom)] md:hidden">
          {nav.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                cn("text-muted-foreground flex min-w-16 flex-1 flex-col items-center gap-0.5 py-2 text-xs", isActive && "text-primary")
              }
            >
              <item.icon className="size-5" />
              {item.label}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
