/**
 * Preview a Client's portal (docs/adr/0036, docs/adr/0046): what their Client logins see, the
 * Dashboard and Next two weeks. Opened from the Clients page and the client's page.
 */
import { Link, useParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { TabsContent } from "@/components/ui/tabs";
import { ClientDashboardView } from "@/features/client-portal/dashboard";
import { UpcomingView } from "@/features/client-portal/upcoming";

const TABS = ["dashboard", "next"] as const;

export function ClientDashboardPage() {
  const { id } = useParams();
  const [tab, setTab] = usePageTab(TABS, "dashboard");
  return (
    <div className="space-y-3">
      <Link to={id ? `/clients/${id}` : "/clients"} className="text-link inline-flex items-center gap-1 text-sm font-medium print:hidden">
        <ArrowLeft className="size-4" aria-hidden /> Client
      </Link>
      <PageTabs
        label="Client portal preview"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "dashboard", label: "Dashboard" },
          { value: "next", label: "Next two weeks" },
        ]}
      >
        <TabsContent value="dashboard">
          <ClientDashboardView clientId={id} preview />
        </TabsContent>
        <TabsContent value="next">
          <UpcomingView clientId={id} />
        </TabsContent>
      </PageTabs>
    </div>
  );
}
