/**
 * Owned by workstream 2: Humanity cutover and data export.
 * Import and export page (senior roles): Humanity import, the weekly Compare with Humanity
 * check, Possible duplicates and Exports. ?tab= picks a tab.
 */
import { useSearchParams } from "react-router";
import { PageHeader } from "@/components/placeholder-page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { HumanityImport } from "@/features/import/humanity-import";
import { ParallelCheck } from "@/features/import/parallel-check";
import { Duplicates } from "@/features/import/duplicates";
import { ExportsPanel } from "@/features/import/exports-panel";

const TABS = [
  { value: "humanity", label: "Import" },
  { value: "compare", label: "Compare" },
  { value: "duplicates", label: "Duplicates" },
  { value: "exports", label: "Exports" },
] as const;

export function ImportPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.value === params.get("tab")) ? params.get("tab")! : "humanity";
  return (
    <div className="space-y-4">
      <PageHeader title="Import and export" description="Move from Humanity to Roster, check the two agree, tidy duplicates, and get your data out as spreadsheets." />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList aria-label="Import and export">
          {TABS.map((t) => <TabsTrigger key={t.value} value={t.value}>{t.label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="humanity"><HumanityImport /></TabsContent>
        <TabsContent value="compare"><ParallelCheck /></TabsContent>
        <TabsContent value="duplicates"><Duplicates /></TabsContent>
        <TabsContent value="exports"><ExportsPanel /></TabsContent>
      </Tabs>
    </div>
  );
}
