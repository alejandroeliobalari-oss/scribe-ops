/**
 * The provider portal (docs/adr/0051): four tabs for a Provider or someone on their clinic team.
 * My schedule (next 14 days and their scribes' time off), My scribes, Requests and Feedback.
 * No navigation, chat, bell or live updates: a Provider login only ever sees its own Providers.
 */
import { LogOut } from "lucide-react";
import { CompanyMark } from "@/features/company/company";
import { Button } from "@/components/ui/button";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { TabsContent } from "@/components/ui/tabs";
import { useMe } from "@/lib/auth";
import { useSignOut } from "@/lib/sign-out";
import { SwitchUserMenu } from "@/features/admin-tools/user-type-switcher";
import { useDocumentTitle } from "@/lib/use-document-title";
import { useMyRequests } from "./api";
import { ScheduleView } from "./schedule";
import { ScribesView } from "./scribes";
import { RequestsView } from "./requests";
import { FeedbackView } from "./feedback";

const TABS = ["schedule", "scribes", "requests", "feedback"] as const;
const TITLES: Record<(typeof TABS)[number], string> = { schedule: "My schedule", scribes: "My scribes", requests: "Requests", feedback: "Feedback" };

export function ProviderShell() {
  const me = useMe();
  const signOut = useSignOut();
  const [tab, setTab] = usePageTab(TABS, "schedule");
  useDocumentTitle(TITLES[tab as (typeof TABS)[number]] ?? "My schedule");
  const requests = useMyRequests();
  const waiting = requests.data?.filter((r) => r.kind !== "compliment" && (r.status === "received" || r.status === "in_progress")).length ?? 0;
  const providers = me.providers ?? [];
  const who = providers.length === 1 ? providers[0]!.name : providers.length > 1 ? `${providers.length} providers` : null;

  return (
    <div className="min-h-svh">
      <header className="bg-card sticky top-0 z-sticky border-b">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-stack px-4">
          <div className="flex min-w-0 items-center gap-stack">
            <CompanyMark company={me.company} className="text-xl" />
            {who && <span className="text-muted-foreground truncate border-l pl-3 text-sm">{who}</span>}
          </div>
          <div className="flex items-center gap-inner">
            <span className="text-muted-foreground hidden text-sm sm:inline">{me.name}</span>
            <SwitchUserMenu />
            <Button variant="ghost" size="sm" onClick={() => void signOut()}>
              <LogOut /> Sign out
            </Button>
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-5xl px-4 py-6">
        {providers.length === 0 ? (
          <div className="rounded-card border p-6 text-sm">
            <h1 className="text-lg font-semibold">No providers yet</h1>
            <p className="text-muted-foreground mt-1">Your login isn't linked to a provider right now. Ask your Roster contact to add you.</p>
          </div>
        ) : (
          <PageTabs
            label="Provider portal sections"
            value={tab}
            onValueChange={setTab}
            items={[
              { value: "schedule", label: "My schedule" },
              { value: "scribes", label: "My scribes" },
              { value: "requests", label: "Requests", count: waiting },
              { value: "feedback", label: "Feedback" },
            ]}
          >
            <TabsContent value="schedule">
              <ScheduleView />
            </TabsContent>
            <TabsContent value="scribes">
              <ScribesView />
            </TabsContent>
            <TabsContent value="requests">
              <RequestsView />
            </TabsContent>
            <TabsContent value="feedback">
              <FeedbackView />
            </TabsContent>
          </PageTabs>
        )}
      </main>
    </div>
  );
}

