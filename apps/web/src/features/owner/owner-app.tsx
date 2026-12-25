/**
 * Owner console for Roster staff (docs/adr/0071), at /owner on the shared address. Its own small
 * app: staff sign in apart from any company, so nothing here depends on a company session. The frame
 * is the admin app's (sidebar on computers, tabs on phones) with four pages.
 */
import { useEffect } from "react";
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Activity, Building2, LogOut, ScrollText, UserPlus, type LucideIcon } from "lucide-react";
import type { OwnerMe } from "@scribe-ops/shared";
import { BrandMark } from "@/components/brand";
import { ConfirmProvider } from "@/components/confirm";
import { QueryError } from "@/components/empty-state";
import { ToastProvider } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TitleTooltips } from "@/components/ui/tooltip";
import { navItem, sidebarSurface, typeCaption } from "@/components/ui/pro";
import { API_URL, ApiError, post } from "@/lib/api";
import { useDocumentTitle } from "@/lib/use-document-title";
import { cn } from "@/lib/utils";
import { Avatar } from "@/layouts/account-menu";
import { ErrorBoundary } from "@/features/platform/error-boundary";
import { useOwnerMe } from "./api";
import { CompaniesPage } from "./companies";
import { CompanyDetailPage } from "./company-detail";
import { HealthPage, StaffLogPage } from "./health";
import { SignUpsPage } from "./sign-ups";
import { GoogleMark } from "@/components/ui/brand-marks";

const NAV: { to: string; label: string; icon: LucideIcon }[] = [
  { to: "/owner", label: "Companies", icon: Building2 },
  { to: "/owner/sign-ups", label: "Sign-ups", icon: UserPlus },
  { to: "/owner/health", label: "Health", icon: Activity },
  { to: "/owner/log", label: "Staff log", icon: ScrollText },
];

export function OwnerApp() {
  const me = useOwnerMe();
  const body = me.error instanceof ApiError ? (me.error.body as { error?: string; to?: string } | null) : null;
  // A company's own address has no console: go to the shared one, same page.
  const elsewhere = body?.error === "wrong_address" ? body.to : undefined;
  useEffect(() => {
    if (elsewhere) window.location.replace(elsewhere + window.location.pathname.replace(/^\/owner/, ""));
  }, [elsewhere]);
  if (me.isPending || elsewhere) {
    return (
      <div className="flex min-h-svh items-center justify-center" role="status" aria-label="Loading the owner console">
        <BrandMark className="text-foreground animate-pulse text-4xl" />
      </div>
    );
  }
  if (!me.data) {
    if (me.error instanceof ApiError && me.error.status === 401) return <StaffSignIn />;
    return (
      <main className="flex min-h-svh items-center justify-center p-6">
        <QueryError message="Can't reach Roster right now. Check your connection." onRetry={() => me.refetch()} />
      </main>
    );
  }
  return (
    <ToastProvider>
      <TitleTooltips />
      <ConfirmProvider>
        <BrowserRouter>
          <Routes>
            <Route path="owner" element={<Shell me={me.data} />}>
              <Route index element={<CompaniesPage />} />
              <Route path="companies/:id" element={<CompanyDetailPage />} />
              <Route path="sign-ups" element={<SignUpsPage />} />
              <Route path="health" element={<HealthPage />} />
              <Route path="log" element={<StaffLogPage />} />
              <Route path="*" element={<Navigate to="/owner" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ConfirmProvider>
    </ToastProvider>
  );
}

function useStaffSignOut() {
  const qc = useQueryClient();
  return async () => {
    await post("/auth/owner/logout").catch(() => undefined);
    qc.removeQueries({ queryKey: ["owner"] });
    window.location.assign("/owner");
  };
}

function Shell({ me }: { me: OwnerMe }) {
  const { pathname } = useLocation();
  const signOut = useStaffSignOut();
  const active = (to: string) => (to === "/owner" ? pathname === "/owner" || pathname.startsWith("/owner/companies") : pathname.startsWith(to));
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [pathname]);
  return (
    <div className="flex min-h-svh">
      <a href="#main" className="bg-primary text-primary-foreground sr-only z-toast rounded-control px-3 py-2 text-sm font-medium focus:not-sr-only focus:fixed focus:top-3 focus:left-3">
        Skip to content
      </a>
      <aside className={cn(sidebarSurface, "sticky top-0 hidden h-svh w-56 shrink-0 flex-col md:flex")}>
        <div className="flex h-14 shrink-0 items-baseline gap-2 px-5 pt-3">
          <BrandMark className="text-3xl" />
          <span className="text-muted-foreground text-xs font-medium">Owner</span>
        </div>
        <nav aria-label="Main" className="flex-1 space-y-px px-2">
          {NAV.map((i) => (
            <Link key={i.to} to={i.to} aria-current={active(i.to) ? "page" : undefined} className={cn(navItem, "gap-stack rounded-control px-2.5 lg:h-7 pointer-coarse:h-11", active(i.to) && "selected text-foreground dark:text-foreground")}>
              <i.icon className={cn("size-4 shrink-0", active(i.to) && "text-brand dark:text-brand")} aria-hidden />
              {i.label}
            </Link>
          ))}
        </nav>
        <div className="flex shrink-0 items-center gap-stack border-t p-3">
          <Avatar name={me.name} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{me.name}</span>
            <span className="text-muted-foreground block truncate text-xs" title={me.email}>
              {me.email}
            </span>
          </span>
          <Button variant="ghost" size="icon-sm" aria-label="Sign out" title="Sign out" onClick={signOut}>
            <LogOut />
          </Button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-card sticky top-0 z-panel flex h-14 items-center gap-2 border-b px-4 pt-[env(safe-area-inset-top)] md:hidden">
          <BrandMark className="text-2xl" />
          <span className="text-muted-foreground flex-1 text-sm font-medium">Owner</span>
          <Button variant="ghost" size="icon-sm" aria-label="Sign out" onClick={signOut}>
            <LogOut />
          </Button>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-page flex-1 p-4 pb-[calc(6rem+env(safe-area-inset-bottom))] outline-none md:p-6 md:pb-10 lg:p-8">
          <ErrorBoundary key={pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
        <nav aria-label="Main" className="bg-card fixed inset-x-0 bottom-0 z-panel flex border-t pb-[env(safe-area-inset-bottom)] md:hidden">
          {NAV.map((i) => (
            <Link key={i.to} to={i.to} aria-current={active(i.to) ? "page" : undefined} className={cn(typeCaption, "text-muted-foreground flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5", active(i.to) && "text-brand dark:text-brand")}>
              <span className={cn("flex h-7 w-12 items-center justify-center rounded-pill", active(i.to) && "bg-selected")}>
                <i.icon className="size-5" aria-hidden />
              </span>
              {i.label}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}

function StaffSignIn() {
  useDocumentTitle("Owner console");
  const qc = useQueryClient();
  const params = new URLSearchParams(window.location.search);
  const tried = params.get("tried");
  const refused = params.get("error") === "not_staff";
  const devLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "");
    try {
      await post("/auth/dev-login", { email, for: "owner" });
      await qc.invalidateQueries({ queryKey: ["owner"] });
    } catch {
      window.location.assign(`/owner?error=not_staff&tried=${encodeURIComponent(email)}`);
    }
  };
  return (
    <main className="flex min-h-svh flex-col items-center justify-center p-6">
      <div className="w-full max-w-sm">
        <BrandMark className="flex justify-center text-5xl" />
        <div className="bg-card mt-8 space-y-4 rounded-sheet border p-6">
          <div className="space-y-1">
            <h1 className="text-lg font-semibold">Owner console</h1>
            <p className="text-muted-foreground text-sm">For the people who run Roster. Looking for your schedule? Use your company's sign-in page.</p>
          </div>
          {refused && (
            <div role="alert" className="text-destructive flex gap-stack text-sm">
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p>
                {tried ? <span className="font-medium break-all">{tried}</span> : "That account"} isn't on the Roster staff list. Pick another Google account.
              </p>
            </div>
          )}
          <Button asChild variant="outline" size="lg" className="w-full">
            <a href={`${API_URL}/auth/google/login?for=owner`}>
              <GoogleMark /> Continue with Google
            </a>
          </Button>
          <a href="/login" className="text-link inline-flex min-h-6 items-center text-sm hover:underline">
            Go to company sign-in
          </a>
          {import.meta.env.DEV && (
            <form onSubmit={devLogin} className="space-y-2 border-t border-dashed pt-4">
              <Label htmlFor="dev-staff">Dev login (local only)</Label>
              <Input id="dev-staff" name="email" type="email" autoComplete="email" />
              <Button type="submit" variant="secondary" size="sm" className="w-full">
                Sign in as this email
              </Button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
