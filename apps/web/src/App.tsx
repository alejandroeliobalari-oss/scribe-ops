import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShell } from "@/layouts/app-shell";
import { MeProvider, useMeQuery } from "@/lib/auth";
import { useLiveSync } from "@/lib/live";
import { LoginPage } from "@/routes/login";
import { BookingPage } from "@/routes/public/book";
import { CalendarPage } from "@/routes/admin/calendar";
import { AdminOpenShiftsPage } from "@/routes/admin/open-shifts";
import { ScribesPage } from "@/routes/admin/scribes";
import { ProvidersPage } from "@/routes/admin/providers";
import { SitesPage } from "@/routes/admin/sites";
import { MeetingsPage } from "@/routes/admin/meetings";
import { TemplatesPage } from "@/routes/admin/templates";
import { MetricsPage } from "@/routes/admin/metrics";
import { SettingsPage } from "@/routes/admin/settings";
import { ReviewPage } from "@/routes/admin/review";
import { TasksPage } from "@/routes/admin/tasks";
import { SheetSyncPage } from "@/routes/admin/sheet-sync";
import { MyShiftsPage } from "@/routes/scribe/my-shifts";
import { ScribeOpenShiftsPage } from "@/routes/scribe/open-shifts";
import { ProviderDocsPage } from "@/routes/scribe/provider-docs";

export function App() {
  const me = useMeQuery();
  useLiveSync(!!me.data);

  // Public Booking Link: works signed in or not (email workstream).
  const booking = window.location.pathname.match(/^\/book\/([^/]+)\/?$/);
  if (booking) return <BookingPage token={decodeURIComponent(booking[1]!)} />;

  if (me.isPending) return <Skeleton className="m-8 h-8 w-48" />;

  return (
    <BrowserRouter>
      {!me.data ? (
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      ) : (
        <MeProvider me={me.data}>
          <Routes>
            <Route element={<AppShell />}>
              {me.data.role === "admin" ? (
                <>
                  <Route index element={<CalendarPage />} />
                  <Route path="open-shifts" element={<AdminOpenShiftsPage />} />
                  <Route path="review" element={<ReviewPage />} />
                  <Route path="tasks" element={<TasksPage />} />
                  <Route path="scribes" element={<ScribesPage />} />
                  <Route path="scribes/sheet" element={<SheetSyncPage target="scribes" />} />
                  <Route path="providers" element={<ProvidersPage />} />
                  <Route path="providers/sheet" element={<SheetSyncPage target="providers" />} />
                  <Route path="sites" element={<SitesPage />} />
                  <Route path="meetings" element={<MeetingsPage />} />
                  <Route path="templates" element={<TemplatesPage />} />
                  <Route path="metrics" element={<MetricsPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                </>
              ) : (
                <>
                  <Route index element={<MyShiftsPage />} />
                  <Route path="open-shifts" element={<ScribeOpenShiftsPage />} />
                  <Route path="provider-docs" element={<ProviderDocsPage />} />
                </>
              )}
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </MeProvider>
      )}
    </BrowserRouter>
  );
}
