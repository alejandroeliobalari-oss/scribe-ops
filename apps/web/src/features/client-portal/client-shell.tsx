/**
 * The client portal (docs/adr/0036, docs/adr/0046): three tabs for a Client login: the metrics
 * Dashboard, Next two weeks (CLI1) and Requests (ask for coverage, raise a concern; CLI3, CLI4).
 * No navigation, chat, bell or live updates: a Client only ever sees their own Client. The welcome
 * (ONB6) opens on the first visit; the satisfaction question (CLI6) once a quarter after that.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LogOut } from "lucide-react";
import { CompanyMark } from "@/features/company/company";
import { Button } from "@/components/ui/button";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { Switch } from "@/components/ui/switch";
import { TabsContent } from "@/components/ui/tabs";
import { useToast } from "@/components/toast";
import { useMe } from "@/lib/auth";
import { useSignOut } from "@/lib/sign-out";
import { SwitchUserMenu } from "@/features/admin-tools/user-type-switcher";
import { usePageViews } from "@/features/follow-up/usage";
import { errText, put } from "@/features/client-reports/api";
import { CT, MINE_KEYS, useClientHome, useMyAsks } from "@/features/client-tools/api";
import { ClientDashboardView } from "./dashboard";
import { RequestsView } from "./requests";
import { SatisfactionDialog, WelcomeDialog } from "./guide";
import { UpcomingView } from "./upcoming";

const TABS = ["dashboard", "next", "requests"] as const;
const clientPage = () => {
  const h = window.location.hash.slice(1);
  return (TABS as readonly string[]).includes(h) ? h : "dashboard";
};

export function ClientShell() {
  const me = useMe();
  const signOut = useSignOut();
  usePageViews("client", clientPage);
  const [tab, setTab] = usePageTab(TABS, "dashboard");
  const home = useClientHome();
  const asks = useMyAsks();
  // Each dialog shows once per visit; closing it records the answer, so it doesn't come back.
  const [welcomeDone, setWelcomeDone] = useState(false);
  const [askedThisVisit, setAskedThisVisit] = useState(false);
  const showWelcome = !!home.data && !home.data.welcomed && !welcomeDone;
  const showSatisfaction = !!home.data?.satisfactionDue && !showWelcome && !welcomeDone && !askedThisVisit;
  const waiting = asks.data?.filter((a) => a.status === "received" || a.status === "in_progress").length ?? 0;

  return (
    <div className="min-h-svh">
      <header className="bg-card sticky top-0 z-sticky border-b print:static print:border-0">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-stack px-4">
          <div className="flex min-w-0 items-center gap-stack">
            <CompanyMark company={me.company} className="text-xl" />
            {me.client && <span className="text-muted-foreground truncate border-l pl-3 text-sm">{me.client.name}</span>}
          </div>
          <div className="flex items-center gap-inner print:hidden">
            <span className="text-muted-foreground hidden text-sm sm:inline">{me.name}</span>
            <SwitchUserMenu />
            <Button variant="ghost" size="sm" onClick={() => void signOut()}>
              <LogOut /> Sign out
            </Button>
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 py-6">
        <PageTabs
          label="Client portal sections"
          value={tab}
          onValueChange={setTab}
          className="print:[&>[role=tablist]]:hidden"
          items={[
            { value: "dashboard", label: "Dashboard" },
            { value: "next", label: "Next two weeks" },
            { value: "requests", label: "Requests", count: waiting },
          ]}
        >
          <TabsContent value="dashboard">
            <ClientDashboardView />
            {home.data && <MonthlyEmailSwitch on={home.data.monthlyEmail} />}
          </TabsContent>
          <TabsContent value="next">
            <UpcomingView />
          </TabsContent>
          <TabsContent value="requests">
            <RequestsView />
          </TabsContent>
        </PageTabs>
      </main>
      {showWelcome && <WelcomeDialog clientName={me.client?.name ?? "your organization"} onDone={() => setWelcomeDone(true)} />}
      {showSatisfaction && <SatisfactionDialog quarter={home.data!.satisfactionDue!} onDone={() => setAskedThisVisit(true)} />}
    </div>
  );
}

/** CLI2: the login's own choice about the monthly email, under the dashboard. */
function MonthlyEmailSwitch({ on }: { on: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const change = async (v: boolean) => {
    setBusy(true);
    try {
      await put(`${CT}/mine/monthly-email`, { on: v });
      MINE_KEYS.forEach((k) => qc.invalidateQueries({ queryKey: k }));
      toast(v ? "You'll get a summary email on the 2nd of each month." : "No more monthly emails.");
    } catch (e) {
      toast(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-6 flex items-center justify-between gap-stack rounded-card border p-4 text-sm print:hidden">
      <span>
        <span id="monthly-email-label" className="font-medium">
          Monthly summary email
        </span>
        <span className="text-muted-foreground block">On the 2nd of each month, last month's numbers and highlights from your account manager.</span>
      </span>
      <Switch checked={on} onCheckedChange={(v) => void change(v)} disabled={busy} aria-labelledby="monthly-email-label" />
    </div>
  );
}
