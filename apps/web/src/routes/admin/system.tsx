/**
 * System health (round two workstream 8, docs/adr/0032): data health, background jobs and
 * free-plan limits, settings history, the quarterly access review and manager handover.
 * Senior roles only. Tabs follow the URL hash (#data, #jobs, #limits, #history, #usage, #access,
 * #handover) so notifications can link straight to one. Feature usage (TRU2, docs/adr/0044) shows
 * which pages each role opens.
 */
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/placeholder-page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCan } from "@/lib/auth";
import { FeatureUsageSection } from "@/features/admin-health/feature-usage";
import { AccessReviewSection, DataHealthSection, HandoverSection, JobsSection, LimitsSection, SettingsHistorySection } from "@/features/admin-health/sections";

const TABS = [
  { value: "data", label: "Data health", team: false },
  { value: "jobs", label: "Jobs and limits", team: false },
  { value: "history", label: "Settings history", team: false },
  { value: "usage", label: "Feature usage", team: false },
  { value: "access", label: "Access review", team: true },
  { value: "handover", label: "Handover", team: true },
] as const;
type Tab = (typeof TABS)[number]["value"];
const fromHash = (): Tab => {
  const h = window.location.hash.slice(1);
  if (h === "limits") return "jobs";
  return (TABS.find((t) => t.value === h)?.value ?? "data") as Tab;
};

export function SystemPage() {
  const team = useCan("team");
  const tabs = TABS.filter((t) => !t.team || team);
  const [tab, setTab] = useState<Tab>(fromHash);
  useEffect(() => {
    const on = () => setTab(fromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const pick = (v: string) => {
    setTab(v as Tab);
    history.replaceState(null, "", `#${v}`);
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="System health"
        description="Fix missing data, check background jobs and free-plan limits, see who changed which setting, and review manager access."
        actions={<Button variant="outline" size="sm" asChild><Link to="/system/components">Component gallery</Link></Button>}
      />
      <Tabs value={tab} onValueChange={pick}>
        <TabsList className="w-full justify-start sm:w-fit" aria-label="System health sections">
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value} className="flex-none">
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="data">
          <DataHealthSection />
        </TabsContent>
        <TabsContent value="jobs" className="space-y-8">
          <JobsSection />
          <LimitsSection />
        </TabsContent>
        <TabsContent value="history">
          <SettingsHistorySection />
        </TabsContent>
        <TabsContent value="usage">
          <FeatureUsageSection />
        </TabsContent>
        {team && (
          <TabsContent value="access">
            <AccessReviewSection />
          </TabsContent>
        )}
        {team && (
          <TabsContent value="handover">
            <HandoverSection />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
