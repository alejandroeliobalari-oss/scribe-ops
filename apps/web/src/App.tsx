import { Suspense, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Me } from "@scribe-ops/shared";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { BrandMark } from "@/components/brand";
import { ConfirmProvider } from "@/components/confirm";
import { ToastProvider } from "@/components/toast";
import { TitleTooltips } from "@/components/ui/tooltip";
import { MeProvider, useMeQuery } from "@/lib/auth";
import { useLiveSync } from "@/lib/live";
import { LoginPage } from "@/routes/login";
import { IdleSignOut } from "@/features/platform/idle-sign-out";
import { ErrorBoundary } from "@/features/platform/error-boundary";
import { SignInAgain } from "@/features/platform/sign-in-again";
import { isSigningOut, resetSigningOut } from "@/lib/session";
import { clearPersistedCache } from "@/lib/query-persist";
import { preloadForStart, preloadLikelyPages } from "@/routes/prefetch";
import {
  AppShell,
  BookingPage,
  ComponentsPage,
  SystemPage,
  CalendarPage,
  TodayPage,
  OpenShiftsRedirect,
  ProviderShell,
  SignInLinkPage,
  PickCompanyPage,
  StartPage,
  OwnerApp,
  SupportBar,
  ScribesPage,
  ScribeProfilePage,
  ChangeRequestsPage,
  PortalDirectoryPage,
  ProvidersPage,
  SitesPage,
  ClientPage,
  ClientDashboardPage,
  ClientShell,
  ClientsPage,
  OrganizationPage,
  MeetingsPage,
  TemplatesPage,
  MetricsPage,
  LeadershipPage,
  SettingsPage,
  ActivityPage,
  TimeOffPage,
  TimeCardsPage,
  PortalTimeCardPage,
  PortalTimeOffPage,
  ReviewPage,
  TasksPage,
  TaskRulesPage,
  SharePage,
  ScribePortalAdminPage,
  PortalShell,
  PortalSchedulePage,
  PortalMePage,
  PortalLibraryPage,
  PortalLibraryDocPage,
  PortalNotificationsPage,
  PortalInstallPage,
  PortalPickupPage,
  ChatPage,
  ApprovalsPage,
  CoveragePage,
  ImportPage,
  MessagesPage,
  SheetsPage,
  AttendancePage,
  PeoplePage,
  TrainingPage,
  ProviderSchedulePage,
  ReportsPage,
  BusinessReviewPage,
  PulsePage,
  NotFoundPage,
  EmergencyPage,
} from "@/routes/pages";

/** When this page loaded: a "me" fetched after this is live, not a saved copy. */
const PAGE_START = Date.now();


const OWNER = /^\/owner(\/|$)/;

export function App() {
  return (
    <ErrorBoundary fullPage>
      {/* Owner console for Roster staff (docs/adr/0071): its own sign-in, apart from any company. */}
      {OWNER.test(window.location.pathname) ? <Suspense fallback={<Loading />}><OwnerApp /></Suspense> : <AppRoutes />}
    </ErrorBoundary>
  );
}

function AppRoutes() {
  const me = useMeQuery();
  // PUB5: when the session ends by itself (not a sign-out), keep the page and ask to sign in again.
  // Only for a person this page has seen signed in: a saved copy from an earlier visit (PRF3)
  // never keeps a page open for someone whose session has ended.
  const qc = useQueryClient();
  const lastMe = useRef<Me | null>(null);
  const onSignIn = window.location.pathname === "/login";
  const expired = !me.data && !me.isPending && !me.isError && !!lastMe.current && !isSigningOut() && !onSignIn;
  if (me.data && me.dataUpdatedAt >= PAGE_START) lastMe.current = me.data;
  // Signed out on purpose and now on the sign-in page: forget the last person.
  else if (!me.data && !me.isPending && !expired) lastMe.current = null;
  // Signed in again after a deliberate sign-out: the next ending is unexpected again.
  if (me.data && isSigningOut()) resetSigningOut();
  const user = me.data ?? (expired ? lastMe.current : null);
  // Signed out (here or elsewhere): drop every saved list, so the next person sees none of it.
  const signedOut = !user && !me.isPending && !me.isError;
  useEffect(() => {
    if (!signedOut) return;
    clearPersistedCache();
    // Sign-in pages keep their own (which company this address is, Pick your company: docs/adr/0067).
    qc.removeQueries({ predicate: (q) => !["me", "address-info", "pick-company", "sign-up"].includes(String(q.queryKey[0])) });
  }, [signedOut, qc]);
  // Client logins (docs/adr/0036) get no live updates: their dashboard refreshes on its own.
  useLiveSync(!!me.data && me.data.role !== "client", me.data?.userId);
  // Each page's code loads on first visit (routes/pages.ts), so scribes on a phone download only the
  // portal. The shell and this page start loading as soon as we know who is signed in, and the main
  // tabs follow in idle time (routes/prefetch.ts).
  if (user) preloadForStart(user.role, window.location.pathname);
  useEffect(() => {
    if (user) preloadLikelyPages();
  }, [user]);

  // Public Booking Link: works signed in or not (email workstream).
  const booking = window.location.pathname.match(/^\/book\/([^/]+)\/?$/);
  if (booking) return <Suspense fallback={null}><BookingPage token={decodeURIComponent(booking[1]!)} /></Suspense>;
  // Provider links (workstream 7): read-only schedule and the monthly pulse, no sign-in.
  // Site Emergency (docs/adr/0026): a Provider confirms they got the "closed today" notice.
  const emergencyLink = window.location.pathname.match(/^\/emergency\/([^/]+)\/?$/);
  if (emergencyLink) return <Suspense fallback={null}><EmergencyPage token={decodeURIComponent(emergencyLink[1]!)} /></Suspense>;
  // Email sign-in link (docs/adr/0051): the person presses Sign in, then lands on /provider.
  if (window.location.pathname === "/sign-in/link") return <Suspense fallback={null}><SignInLinkPage /></Suspense>;
  // Pick your company (docs/adr/0067): one Google account in several companies, before any session exists.
  if (window.location.pathname === "/pick-company") return <Suspense fallback={null}><PickCompanyPage /></Suspense>;
  // Start Roster for your team (docs/adr/0072): a new company's sign-up, before any session exists.
  if (/^\/start\/?$/.test(window.location.pathname)) return <Suspense fallback={null}><StartPage /></Suspense>;
  const providerLink = window.location.pathname.match(/^\/(p|pulse)\/([^/]+)\/?$/);
  if (providerLink) {
    const token = decodeURIComponent(providerLink[2]!);
    return <Suspense fallback={null}>{providerLink[1] === "p" ? <ProviderSchedulePage token={token} /> : <PulsePage token={token} />}</Suspense>;
  }

  // A saved copy of "me" (PRF3) waits for the server to confirm who is signed in, so nobody sees
  // the last person's lists on a shared computer. Offline (paused or failed), the copy is used.
  const unconfirmed = !!me.data && me.dataUpdatedAt < PAGE_START && me.fetchStatus === "fetching";
  if (me.isPending || unconfirmed) return <Loading />;

  if (me.isError && !user) {
    return (
      <div className="flex min-h-svh flex-col items-center justify-center gap-stack p-6 text-center">
        <BrandMark className="text-4xl" />
        <p className="max-w-xs text-sm">Can't reach Roster right now. Check your connection, then try again.</p>
        <button type="button" onClick={() => me.refetch()} className="text-link text-sm font-medium underline-offset-4 hover:underline">
          Try again
        </button>
      </div>
    );
  }

  return (
    <ToastProvider>
    <TitleTooltips />
    <ConfirmProvider>
    <BrowserRouter>
      {!user ? (
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      ) : (
        <MeProvider me={user}>
          <SignInAgain expired={expired} />
          <IdleSignOut />
          {user.support && <Suspense fallback={null}><SupportBar support={user.support} company={user.company?.name} /></Suspense>}
          {user.role === "provider" ? (
            // Provider logins see only their own Providers (docs/adr/0051), at /provider; the API refuses everything else.
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="provider" element={<ProviderShell />} />
                <Route path="*" element={<Navigate to={`/provider${window.location.hash}`} replace />} />
              </Routes>
            </Suspense>
          ) : user.role === "client" ? (
            // Client logins see only their own Client's metrics (docs/adr/0036); the API refuses everything else.
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="*" element={<ClientShell />} />
              </Routes>
            </Suspense>
          ) : user.role === "scribe" ? (
            // Scribes only ever see the portal (docs/adr/0009); the API keeps every other route admin-only.
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route element={<PortalShell />}>
                  <Route index element={<PortalSchedulePage />} />
                  <Route path="open-shifts" element={<PortalPickupPage />} />
                  <Route path="time-off" element={<PortalTimeOffPage />} />
                  <Route path="time-card" element={<PortalTimeCardPage />} />
                  <Route path="me" element={<PortalMePage />} />
                  <Route path="chat" element={<ChatPage variant="portal" />} />
                  <Route path="chat/:channelId" element={<ChatPage variant="portal" />} />
                  <Route path="scribes" element={<PortalDirectoryPage />} />
                  <Route path="install" element={<PortalInstallPage />} />
                  <Route path="notifications" element={<PortalNotificationsPage />} />
                  <Route path="library" element={<PortalLibraryPage />} />
                  <Route path="library/:id" element={<PortalLibraryDocPage />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            </Suspense>
          ) : (
            <Suspense fallback={<Loading />}>
            <Routes>
              {/* Printable business review pack (round two WS6): outside the shell so it prints clean. */}
              <Route
                path="business-review/:clientId"
                element={
                  user.noClients ? (
                    <NoClients />
                  ) : (
                    <Suspense fallback={null}>
                      <BusinessReviewPage />
                    </Suspense>
                  )
                }
              />
              <Route element={<AppShell />}>
                <Route index element={<CalendarPage />} />
                <Route path="today" element={<TodayPage />} />
                <Route path="open-shifts" element={<OpenShiftsRedirect />} />
                <Route path="coverage" element={<CoveragePage />} />
                <Route path="approvals" element={<ApprovalsPage />} />
                <Route path="review" element={<ReviewPage />} />
                <Route path="tasks" element={<TasksPage />} />
                <Route path="tasks/rules" element={<TaskRulesPage />} />
                <Route path="scribes" element={<ScribesPage />} />
                <Route path="scribes/:id" element={<ScribeProfilePage />} />
                <Route path="change-requests" element={<ChangeRequestsPage />} />
                <Route path="providers" element={<ProvidersPage />} />
                <Route path="sheets" element={<SheetsPage />} />
                <Route path="sites" element={<SitesPage />} />
                <Route path="clients" element={user.noClients ? <NoClients /> : <ClientsPage />} />
                <Route path="clients/:id" element={user.noClients ? <NoClients /> : <ClientPage />} />
                <Route path="clients/:id/dashboard" element={user.noClients ? <NoClients /> : <ClientDashboardPage />} />
                <Route path="organization" element={<OrganizationPage />} />
                <Route path="meetings" element={<MeetingsPage />} />
                <Route path="templates" element={<TemplatesPage />} />
                <Route path="messages" element={<MessagesPage />} />
                <Route path="chat" element={user.support ? <SupportClosed /> : <ChatPage variant="admin" />} />
                <Route path="chat/:channelId" element={user.support ? <SupportClosed /> : <ChatPage variant="admin" />} />
                <Route path="metrics" element={<MetricsPage />} />
                <Route path="leadership" element={<LeadershipPage />} />
                <Route path="reports" element={<ReportsPage />} />
                <Route path="activity" element={<ActivityPage />} />
                <Route path="time-off" element={<TimeOffPage />} />
                <Route path="time-cards" element={<TimeCardsPage />} />
                <Route path="settings" element={<SettingsPage />} />
                <Route path="share" element={<SharePage />} />
                <Route path="import" element={<ImportPage />} />
                <Route path="attendance" element={<AttendancePage />} />
                <Route path="people" element={<PeoplePage />} />
                <Route path="training" element={<TrainingPage />} />
                <Route path="system" element={<SystemPage />} />
                <Route path="system/components" element={<ComponentsPage />} />
                <Route path="scribe-portal" element={<ScribePortalAdminPage />} />
                {/* A staff alert opened from the bell: the owner console is its own app. */}
                <Route path="owner/*" element={<OpenOwner />} />
                {/* Signed in already (or just now): the sign-in page's address opens the Calendar. */}
                <Route path="login" element={<Navigate to="/" replace />} />
                <Route path="calendar" element={<Navigate to="/" replace />} />
                {/* PUB3: an unknown address says so instead of quietly opening the Calendar. */}
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
            </Suspense>
          )}
        </MeProvider>
      )}
    </BrowserRouter>
    </ConfirmProvider>
    </ToastProvider>
  );
}

function Loading() {
  return (
    <div className="flex min-h-svh items-center justify-center" role="status" aria-label="Loading Roster">
      {/* Large bold text: 3:1 contrast even at the pulse's faintest, so axe passes if it runs mid-load. */}
      <BrandMark className="text-foreground animate-pulse text-4xl" />
    </div>
  );
}

/** Chat, for Roster support looking inside a company: the API refuses it too. */
function SupportClosed() {
  return (
    <div className="space-y-2">
      <h1 data-page-title className="text-title-page font-title font-semibold">Chat</h1>
      <p className="text-muted-foreground text-sm">Messages stay closed to Roster support.</p>
    </div>
  );
}

/** Leaves this app for the owner console, which App picks by address when it loads. */
function OpenOwner() {
  useEffect(() => {
    window.location.reload();
  }, []);
  return <Loading />;
}

/** A company with no clients has no client pages (docs/adr/0070): old links land on Organization. */
function NoClients() {
  return <Navigate to="/organization" replace />;
}
