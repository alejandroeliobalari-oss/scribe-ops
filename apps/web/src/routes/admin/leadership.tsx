/**
 * Leadership (round-three ideas WS7, docs/adr/0048): the Senior Chief's and chiefs' page.
 * - Check-in pack (SEN1): one chief's week on one page, for the weekly check-in.
 * - Regular scribes (SEN2): every provider's regular scribe and backup; drag or tap to change.
 * - Goals (SEN3): targets per Division on fill rate, time to fill, late corrections, call-outs.
 * - End of day (SEN4): chiefs send their summary; senior roles read everyone's.
 * New scribe check-ins (CHF4) are on Today; preference sheet summaries (CHF5) on each provider.
 */
import { useSearchParams } from "react-router";
import { seesAllDivisions } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { TabsContent } from "@/components/ui/tabs";
import { useMe } from "@/lib/auth";
import { useDocumentTitle } from "@/lib/use-document-title";
import { PackTab } from "@/features/leadership/pack";
import { BoardTab } from "@/features/leadership/board";
import { GoalsTab } from "@/features/leadership/goals";
import { DayTab } from "@/features/leadership/day";
import { useBoard } from "@/features/leadership/api";
import { orgToday } from "@/lib/org-zone";

const TABS = ["pack", "board", "goals", "day"] as const;

export function LeadershipPage() {
  useDocumentTitle("Leadership");
  const me = useMe();
  const [params] = useSearchParams();
  const [tab, setTab] = usePageTab(TABS, "pack");
  const senior = seesAllDivisions(me.role);
  const isChief = me.role === "chief_scribe";
  const board = useBoard();
  const today = orgToday();
  return (
    <div className="space-y-4">
      <PageHeader
        title="Leadership"
        description={senior ? "Weekly check-ins with each chief, regular scribes, division goals and end-of-day summaries." : "Your weekly check-in pack, regular scribes, division goals and end-of-day summary."}
      />
      <PageTabs
        label="Leadership sections"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "pack", label: "Check-in pack" },
          { value: "board", label: "Regular scribes", count: board.data?.providers.filter((p) => p.flags.includes("no_backup") || p.flags.includes("no_regular")).length },
          { value: "goals", label: "Goals" },
          { value: "day", label: "End of day" },
        ]}
      >
        <TabsContent value="pack" className="space-y-4">
          <PackTab myUserId={me.userId} isChief={isChief} />
        </TabsContent>
        <TabsContent value="board" className="space-y-4">
          <BoardTab />
        </TabsContent>
        <TabsContent value="goals" className="space-y-4">
          <GoalsTab divisions={board.data?.divisions ?? []} canAdd />
        </TabsContent>
        <TabsContent value="day" className="space-y-4">
          <DayTab today={today} isChief={isChief} initialDate={params.get("date")} />
        </TabsContent>
      </PageTabs>
    </div>
  );
}
