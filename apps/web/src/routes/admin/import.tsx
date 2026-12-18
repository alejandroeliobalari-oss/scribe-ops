/**
 * Owned by workstream 2: imports and data export.
 * Import and export page (senior roles): import Scribes and Shifts from CSV, Excel or Google
 * Sheets, Possible duplicates, and Exports. ?tab= picks a tab.
 */
import { useSearchParams } from "react-router";
import { PageHeader } from "@/components/placeholder-page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TableImport } from "@/features/import/table-import";
import { Duplicates } from "@/features/import/duplicates";
import { ExportsPanel } from "@/features/import/exports-panel";

const TABS = [
  { value: "import", label: "Import" },
  { value: "duplicates", label: "Duplicates" },
  { value: "exports", label: "Exports" },
] as const;

export function ImportPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((t) => t.value === params.get("tab")) ? params.get("tab")! : "import";
  return (
    <div className="space-y-4">
      <PageHeader title="Import and export" description="Bring scribes and shifts in from spreadsheets, tidy duplicates, and get your data out as CSV files or Google Sheets." />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList aria-label="Import and export">
          {TABS.map((t) => <TabsTrigger key={t.value} value={t.value}>{t.label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value="import"><TableImport /></TabsContent>
        <TabsContent value="duplicates"><Duplicates /></TabsContent>
        <TabsContent value="exports"><ExportsPanel /></TabsContent>
      </Tabs>
    </div>
  );
}
