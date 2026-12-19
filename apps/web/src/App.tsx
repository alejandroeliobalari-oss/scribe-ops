import { lazy, Suspense, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isOutsideLogin, type Me } from "@scribe-ops/shared";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { BrandMark } from "@/components/brand";
import { ConfirmProvider } from "@/components/confirm";
import { ToastProvider } from "@/components/toast";
import { TitleTooltips } from "@/components/ui/tooltip";
import { MeProvider, useMeQuery } from "@/lib/auth";
import { useLiveSync } from "@/lib/live";
import { LoginPage } from "@/routes/login";
import { IdleSignOut } from "@/features/platform/idle-sign-out";
import { ViewAsBanner } from "@/features/admin-tools/view-as-banner";
import { ErrorBoundary } from "@/features/platform/error-boundary";
import { SignInAgain } from "@/features/platform/sign-in-again";
import { isSigningOut, resetSigningOut } from "@/lib/session";
import { clearPersistedCache } from "@/lib/query-persist";

/** When this page loaded: a "me" fetched after this is live, not a saved copy. */
const PAGE_START = Date.now();

// Each page loads on first visit, so the first screen appears sooner. The admin shell, the
// public booking page and What's new load on demand too, so scribes on a phone download only
// the portal (MOB3 speed pass, docs/adr/0033).
const AppShell = lazy(() => import("@/layouts/app-shell").then((m) => ({ default: m.AppShell })));
const BookingPage = lazy(() => import("@/routes/public/book").then((m) => ({ default: m.BookingPage })));
const WhatsNew = lazy(() => import("@/features/platform/whats-new").then((m) => ({ default: m.WhatsNew })));
const ComponentsPage = lazy(() => import("@/routes/admin/components").then((m) => ({ default: m.ComponentsPage })));
const SystemPage = lazy(() => import("@/routes/admin/system").then((m) => ({ default: m.SystemPage })));
const CalendarPage = lazy(() => import("@/routes/admin/calendar").then((m) => ({ default: m.CalendarPage })));
const TodayPage = lazy(() => import("@/routes/admin/today").then((m) => ({ default: m.TodayPage })));
const AdminOpenShiftsPage = lazy(() => import("@/routes/admin/open-shifts").then((m) => ({ default: m.AdminOpenShiftsPage })));
const ScribesPage = lazy(() => import("@/routes/admin/scribes").then((m) => ({ default: m.ScribesPage })));
const ScribeProfilePage = lazy(() => import("@/routes/admin/scribe-profile").then((m) => ({ default: m.ScribeProfilePage })));
const ChangeRequestsPage = lazy(() => import("@/routes/admin/change-requests").then((m) => ({ default: m.ChangeRequestsPage })));
const PortalDirectoryPage = lazy(() => import("@/portal/directory").then((m) => ({ default: m.DirectoryPage })));
const ProvidersPage = lazy(() => import("@/routes/admin/providers").then((m) => ({ default: m.ProvidersPage })));
const SitesPage = lazy(() => import("@/routes/admin/sites").then((m) => ({ default: m.SitesPage })));
const ClientPage = lazy(() => import("@/routes/admin/client").then((m) => ({ default: m.ClientPage })));
const ClientDashboardPage = lazy(() => import("@/routes/admin/client-dashboard").then((m) => ({ default: m.ClientDashboardPage })));
const ProviderShell = lazy(() => import("@/features/provider-portal/provider-shell").then((m) => ({ default: m.ProviderShell })));
const SignInLinkPage = lazy(() => import("@/features/provider-portal/sign-in-link").then((m) => ({ default: m.SignInLinkPage })));
const ClientShell = lazy(() => import("@/features/client-portal/client-shell").then((m) => ({ default: m.ClientShell })));
const ClientsPage = lazy(() => import("@/routes/admin/clients").then((m) => ({ default: m.ClientsPage })));
const OrganizationPage = lazy(() => import("@/routes/admin/organization").then((m) => ({ default: m.OrganizationPage })));
const MeetingsPage = lazy(() => import("@/routes/admin/meetings").then((m) => ({ default: m.MeetingsPage })));
const TemplatesPage = lazy(() => import("@/routes/admin/templates").then((m) => ({ default: m.TemplatesPage })));
const MetricsPage = lazy(() => import("@/routes/admin/metrics").then((m) => ({ default: m.MetricsPage })));
const LeadershipPage = lazy(() => import("@/routes/admin/leadership").then((m) => ({ default: m.LeadershipPage })));
const SettingsPage = lazy(() => import("@/routes/admin/settings").then((m) => ({ default: m.SettingsPage })));
const ActivityPage = lazy(() => import("@/routes/admin/activity").then((m) => ({ default: m.ActivityPage })));
const TimeOffPage = lazy(() => import("@/routes/admin/time-off").then((m) => ({ default: m.TimeOffPage })));
const TimeCardsPage = lazy(() => import("@/routes/admin/time-cards").then((m) => ({ default: m.TimeCardsPage })));
const PortalTimeCardPage = lazy(() => import("@/portal/time-card").then((m) => ({ default: m.TimeCardPage })));
const PortalTimeOffPage = lazy(() => import("@/portal/time-off").then((m) => ({ default: m.TimeOffPage })));
const ReviewPage = lazy(() => import("@/routes/admin/review").then((m) => ({ default: m.ReviewPage })));
const TasksPage = lazy(() => import("@/routes/admin/tasks").then((m) => ({ default: m.TasksPage })));
const TaskRulesPage = lazy(() => import("@/routes/admin/task-rules").then((m) => ({ default: m.TaskRulesPage })));
const SharePage = lazy(() => import("@/routes/admin/share").then((m) => ({ default: m.SharePage })));
const ScribePortalAdminPage = lazy(() => import("@/routes/admin/scribe-portal").then((m) => ({ default: m.ScribePortalPage })));
const PortalShell = lazy(() => import("@/portal/portal-shell").then((m) => ({ default: m.PortalShell })));
const PortalSchedulePage = lazy(() => import("@/portal/schedule").then((m) => ({ default: m.SchedulePage })));
const PortalMePage = lazy(() => import("@/portal/me").then((m) => ({ default: m.MePage })));
const PortalLibraryPage = lazy(() => import("@/portal/library").then((m) => ({ default: m.LibraryPage })));
const PortalLibraryDocPage = lazy(() => import("@/portal/library").then((m) => ({ default: m.LibraryDocPage })));
const PortalNotificationsPage = lazy(() => import("@/portal/notifications").then((m) => ({ default: m.PortalNotificationsPage })));
const PortalInstallPage = lazy(() => import("@/portal/install").then((m) => ({ default: m.InstallPage })));
const PortalPickupPage = lazy(() => import("@/portal/pickup").then((m) => ({ default: m.PickupPage })));
const ChatPage = lazy(() => import("@/features/chat/chat-page").then((m) => ({ default: m.ChatPage })));
const ApprovalsPage = lazy(() => import("@/routes/admin/approvals").then((m) => ({ default: m.ApprovalsPage })));
const CoveragePage = lazy(() => import("@/routes/admin/coverage").then((m) => ({ default: m.CoveragePage })));
const ImportPage = lazy(() => import("@/routes/admin/import").then((m) => ({ default: m.ImportPage })));
const MessagesPage = lazy(() => import("@/routes/admin/messages").then((m) => ({ default: m.MessagesPage })));
const SheetsPage = lazy(() => import("@/routes/admin/sheets").then((m) => ({ default: m.SheetsPage })));
const AttendancePage = lazy(() => import("@/routes/admin/attendance").then((m) => ({ default: m.AttendancePage })));
const PeoplePage = lazy(() => import("@/routes/admin/people").then((m) => ({ default: m.PeoplePage })));
const TrainingPage = lazy(() => import("@/routes/admin/training").then((m) => ({ default: m.TrainingPage })));
const ProviderSchedulePage = lazy(() => import("@/routes/public/provider").then((m) => ({ default: m.ProviderSchedulePage })));
const ReportsPage = lazy(() => import("@/routes/admin/reports").then((m) => ({ default: m.ReportsPage })));
const BusinessReviewPage = lazy(() => import("@/routes/admin/business-review").then((m) => ({ default: m.BusinessReviewPage })));
const PulsePage = lazy(() => import("@/routes/public/provider").then((m) => ({ default: m.PulsePage })));
const NotFoundPage = lazy(() => import("@/features/platform/not-found").then((m) => ({ default: m.NotFoundPage })));
const EmergencyPage = lazy(() => import("@/routes/public/provider").then((m) => ({ default: m.EmergencyPage })));

export function App() {
  return (
    <ErrorBoundary fullPage>
      <AppRoutes />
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
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
  }, [signedOut, qc]);
  // Client logins (docs/adr/0036) get no live updates: their dashboard refreshes on its own.
  // Provider logins (docs/adr/0051) don't either.
  useLiveSync(!!me.data && !isOutsideLogin(me.data.role), me.data?.userId);

  // Public Booking Link: works signed in or not (email workstream).
  const booking = window.location.pathname.match(/^\/book\/([^/]+)\/?$/);
  if (booking) return <Suspense fallback={null}><BookingPage token={decodeURIComponent(booking[1]!)} /></Suspense>;
  // Provider links (workstream 7): read-only schedule and the monthly pulse, no sign-in.
  // Site Emergency (docs/adr/0026): a Provider confirms they got the "closed today" notice.
  const emergencyLink = window.location.pathname.match(/^\/emergency\/([^/]+)\/?$/);
  if (emergencyLink) return <Suspense fallback={null}><EmergencyPage token={decodeURIComponent(emergencyLink[1]!)} /></Suspense>;
  // Email sign-in link (docs/adr/0051): the person presses Sign in, then lands on /provider.
  if (window.location.pathname === "/sign-in/link") return <Suspense fallback={null}><SignInLinkPage /></Suspense>;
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
          <ViewAsBanner />
          {!user.viewAsBy && !isOutsideLogin(user.role) && (
            <Suspense fallback={null}>
              <WhatsNew />
            </Suspense>
          )}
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
                  <Suspense fallback={null}>
                    <BusinessReviewPage />
                  </Suspense>
                }
              />
              <Route element={<AppShell />}>
                <Route index element={<CalendarPage />} />
                <Route path="today" element={<TodayPage />} />
                <Route path="open-shifts" element={<AdminOpenShiftsPage />} />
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
                <Route path="clients" element={<ClientsPage />} />
                <Route path="clients/:id" element={<ClientPage />} />
                <Route path="clients/:id/dashboard" element={<ClientDashboardPage />} />
                <Route path="organization" element={<OrganizationPage />} />
                <Route path="meetings" element={<MeetingsPage />} />
                <Route path="templates" element={<TemplatesPage />} />
                <Route path="messages" element={<MessagesPage />} />
                <Route path="chat" element={<ChatPage variant="admin" />} />
                <Route path="chat/:channelId" element={<ChatPage variant="admin" />} />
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
