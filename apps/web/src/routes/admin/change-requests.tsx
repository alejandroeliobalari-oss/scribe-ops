/**
 * Change requests (docs/adr/0023): Scribe Change Requests waiting for me (I run that Scribe's
 * Divisions, or I'm a senior role), the ones I sent, and (senior roles) every request.
 * Behind the scribe_profiles flag.
 */
import { useSearchParams } from "react-router";
import { GitPullRequestArrow } from "lucide-react";
import { PageHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCan } from "@/lib/auth";
import { useFlag } from "@/lib/flags";
import { ChangeRequestCard } from "@/features/scribe-profiles/change-requests";
import { useChangeRequests, type Box } from "@/features/scribe-profiles/api";
import { errorMessage } from "@/features/directory/shared";

const EMPTY: Record<Box, string> = {
  inbox: "No profile changes waiting. When a Chief Scribe in another division asks to change one of your scribes, it shows up here.",
  sent: "No profile changes sent. Open a scribe in another division, edit their details and send the change.",
  all: "No profile changes yet. Edits other chiefs ask for, and the ones you send, show up here.",
};

export function ChangeRequestsPage() {
  const on = useFlag("scribe_profiles");
  const senior = useCan("edit_directory");
  const [params, setParams] = useSearchParams();
  const box = (["inbox", "sent", "all"].includes(params.get("box") ?? "") ? params.get("box") : "inbox") as Box;
  const inbox = useChangeRequests("inbox");
  const list = useChangeRequests(box);

  if (!on) return <PageHeader title="Profile changes" description="Scribe profiles are turned off for your organization." />;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Profile changes"
        description="Approve or decline the edits other chiefs want to make to scribes in your divisions."
      />
      <Tabs value={box} onValueChange={(v) => setParams(v === "inbox" ? {} : { box: v }, { replace: true })}>
        <TabsList aria-label="Profile changes">
          <TabsTrigger value="inbox">
            Waiting for me {inbox.data && inbox.data.length > 0 && <TabsCount>{inbox.data.length}</TabsCount>}
          </TabsTrigger>
          <TabsTrigger value="sent">Sent by me</TabsTrigger>
          {senior && <TabsTrigger value="all">All</TabsTrigger>}
        </TabsList>
        <TabsContent value={box} className="space-y-3">
          {list.isPending ? (
            <Skeleton className="h-28" />
          ) : list.isError ? (
            <Card className="max-w-row py-0">
              <QueryError message={errorMessage(list.error)} onRetry={() => list.refetch()} />
            </Card>
          ) : list.data.length === 0 ? (
            <Card className="max-w-row py-0">
              <EmptyState icon={GitPullRequestArrow} title={box === "inbox" ? "No profile changes waiting" : "No profile changes"}>
                {EMPTY[box]}
              </EmptyState>
            </Card>
          ) : (
            list.data.map((r) => <ChangeRequestCard key={r.id} request={r} />)
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
