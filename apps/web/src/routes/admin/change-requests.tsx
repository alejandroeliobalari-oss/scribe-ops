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
import { SnoozeButton, SnoozedNote, useSnoozedKeys } from "@/features/follow-up/snooze";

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
  // Snoozed ones (EVE9) leave "Waiting for me" until they come back.
  const snoozed = useSnoozedKeys();
  const isSnoozed = (id: string) => snoozed.has(`scribe_change:${id}`);
  const waiting = (inbox.data ?? []).filter((r) => !isSnoozed(r.id));
  const rows = box === "inbox" ? (list.data ?? []).filter((r) => !isSnoozed(r.id)) : (list.data ?? []);
  const snoozedRows = box === "inbox" ? (list.data ?? []).filter((r) => isSnoozed(r.id)) : [];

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
            Waiting for me {waiting.length > 0 && <TabsCount>{waiting.length}</TabsCount>}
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
          ) : rows.length === 0 && !snoozedRows.length ? (
            <Card className="max-w-row py-0">
              <EmptyState icon={GitPullRequestArrow} title={box === "inbox" ? "No profile changes waiting" : "No profile changes"}>
                {EMPTY[box]}
              </EmptyState>
            </Card>
          ) : (
            <>
              {rows.map((r) => (
                <div key={r.id} className="space-y-1">
                  <ChangeRequestCard request={r} />
                  {box === "inbox" && r.status === "pending" && (
                    <div className="flex max-w-row justify-end">
                      <SnoozeButton target={{ itemType: "scribe_change", itemId: r.id, title: `Profile change for ${r.scribeName}`, link: "/change-requests" }} />
                    </div>
                  )}
                </div>
              ))}
              {snoozedRows.length > 0 && (
                <details className="max-w-row">
                  <summary className="text-muted-foreground cursor-pointer text-sm">Snoozed ({snoozedRows.length})</summary>
                  <ul className="mt-2 divide-y rounded-card border" aria-label="Snoozed profile changes">
                    {snoozedRows.map((r) => (
                      <li key={r.id} className="flex flex-col gap-inner px-4 py-2 sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-sm">
                          Profile change for <span className="font-medium">{r.scribeName}</span> from {r.requestedBy.name}
                        </span>
                        <SnoozedNote snooze={snoozed.get(`scribe_change:${r.id}`)!} />
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
