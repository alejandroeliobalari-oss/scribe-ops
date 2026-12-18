/**
 * Review Queue (owned by workstream: AI assistant). Every change the AI proposes from email
 * waits here; nothing happens until the Admin approves it (docs/adr/0006).
 */
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/components/toast";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Inbox } from "lucide-react";
import { Link } from "react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Pencil, RefreshCw, X } from "lucide-react";
import type { SuggestionPayload, SuggestionView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { formatDate, timeAgo, useAssistantStatus } from "@/components/assistant/api";
import { LdaRequestsCard } from "@/components/assistant/lda-requests-card";
import { LeavingSoonCard } from "@/components/assistant/leaving-soon-card";
import { isEditable, SuggestionEditor } from "@/components/assistant/suggestion-editor";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";

const KIND_LABEL: Record<SuggestionView["kind"], string> = {
  lda_update: "LDA update",
  create_task: "New task",
  drop_request: "Drop Request",
  shift_request: "Shift Request",
  provider_contact_update: "Provider contact",
  preference_note: "Preference note",
  new_scribe: "New scribe",
  reassign_shifts: "Shift change",
  schedule_change: "Regular schedule",
};

const TABS = ["pending", "approved", "rejected", "expired"] as const;
type Tab = (typeof TABS)[number];

/** What approving will do, in plain words. */
function describe(p: SuggestionPayload): string {
  switch (p.kind) {
    case "lda_update":
      return p.lastDayAvailable ? `Set last day available to ${formatDate(p.lastDayAvailable)}` : "Clear the last day available (not leaving)";
    case "create_task":
      return `Add task: ${p.task.title}${p.task.dueDate ? ` (due ${formatDate(p.task.dueDate)})` : ""}`;
    case "drop_request":
      return `Create a ${p.isCallOut ? "same-day call-out " : ""}Drop Request${p.reason ? `: ${p.reason}` : ""}`;
    case "shift_request":
      return "Create a Shift Request for this open shift";
    case "provider_contact_update":
      return `Update contact: ${[p.email, p.phone].filter(Boolean).join(", ")}`;
    case "preference_note":
      return `Add a task to file this preference: ${p.note}`;
    case "new_scribe":
      return `Add scribe ${p.scribe.name} (${p.scribe.workEmail})`;
    case "reassign_shifts": {
      const n = p.shiftIds.length;
      const what = `${n} shift${n === 1 ? "" : "s"}`;
      const list = p.shiftLabels.length ? `: ${p.shiftLabels.join("; ")}` : "";
      return p.toScribeId ? `Give ${what} to ${p.toScribeName ?? "another scribe"}${list}` : `Open ${what} for pickup${list}`;
    }
    case "schedule_change":
      return p.replacesPatternId
        ? `Replace the current regular schedule with ${p.label}. The regular scribe stays the same.`
        : `Add a regular schedule: ${p.label}. New shifts start open.`;
  }
}

const ERRORS: Record<string, string> = {
  not_pending: "Already decided, maybe on another device.",
  not_found: "This suggestion no longer exists.",
  invalid_input: "Some of the edited fields aren't valid.",
};

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const b = e.body as { message?: string; error?: string } | null;
    return b?.message ?? (b?.error && ERRORS[b.error]) ?? "That didn't work. Try again.";
  }
  return "Couldn't reach Roster. Check your connection.";
}

const TAB_LABEL: Record<Tab, string> = { pending: "Pending", approved: "Approved", rejected: "Rejected", expired: "Expired" };

function SuggestionCard({ s }: { s: SuggestionView }) {
  const [editing, setEditing] = useState(false);
  const toast = useToast();
  const approve = useMutation({
    mutationFn: (payload?: SuggestionPayload) => post(`/api/assistant/suggestions/${s.id}/approve`, payload ? { payload } : {}),
    onSuccess: () => {
      setEditing(false);
      toast(`Approved: ${KIND_LABEL[s.kind]}`);
    },
  });
  const reject = useMutation({ mutationFn: () => post(`/api/assistant/suggestions/${s.id}/reject`), onSuccess: () => toast("Rejected. Nothing changed.") });
  const busy = approve.isPending || reject.isPending;
  const who = s.scribeName ?? s.providerName;
  const low = s.confidence !== null && s.confidence < 50;

  return (
    <Card className={cn("gap-stack py-4", low && s.status === "pending" && "border-warning/50")}>
      <CardContent className="space-y-2 px-4">
        <div className="flex flex-wrap items-center gap-stack">
          <Badge variant="secondary">{KIND_LABEL[s.kind]}</Badge>
          {who && <span className="text-sm font-medium">{who}</span>}
          {s.confidence !== null && (
            <Badge variant={low ? "warning" : "outline"} title="How sure the assistant is">
              {low ? "Low confidence" : `${s.confidence}% sure`}
            </Badge>
          )}
          <time className="text-muted-foreground ml-auto text-xs" dateTime={s.createdAt} title={new Date(s.createdAt).toLocaleString()}>
            {timeAgo(s.createdAt)}
          </time>
        </div>
        <p className="text-sm font-medium">{s.summary}</p>
        <p className="text-sm">
          <span className="text-muted-foreground">If you approve: </span>
          {describe(s.payload)}
        </p>
        {s.shiftLabel && <p className="text-muted-foreground text-xs">Shift: {s.shiftLabel}</p>}
        {s.rationale && <p className="text-muted-foreground text-xs italic">“{s.rationale.replace(/^["“”']+|["“”']+$/g, "")}”</p>}
        {(approve.error || reject.error) && (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(approve.error ?? reject.error)}</AlertDescription>
          </Alert>
        )}
        {editing ? (
          <SuggestionEditor
            id={s.id}
            initial={s.payload}
            pending={approve.isPending}
            onCancel={() => setEditing(false)}
            onApprove={(payload) => approve.mutate(payload)}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-stack pt-1">
            {s.status === "pending" && (
              <>
                <Button size="sm" disabled={busy && !approve.isPending} loading={approve.isPending} onClick={() => approve.mutate(undefined)}>
                  <Check /> Approve
                </Button>
                {isEditable(s.kind) && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(true)}>
                    <Pencil /> Edit
                  </Button>
                )}
                <Button size="sm" variant="ghost" disabled={busy && !reject.isPending} loading={reject.isPending} onClick={() => reject.mutate()}>
                  <X /> Reject
                </Button>
              </>
            )}
            {s.status !== "pending" && (
              <span className="text-muted-foreground text-xs">
                {TAB_LABEL[s.status as Tab] ?? s.status} {s.decidedAt ? timeAgo(s.decidedAt) : ""}
              </span>
            )}
            {s.gmailMessageId && (
              <Button asChild size="sm" variant="link" className="ml-auto px-0">
                <a href={`https://mail.google.com/mail/u/0/#all/${s.gmailMessageId}`} target="_blank" rel="noreferrer">
                  Open email <ExternalLink />
                </a>
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ReviewPage() {
  const [tab, setTab] = useState<Tab>("pending");
  const list = useQuery({
    queryKey: liveKey("suggestion", "list", tab),
    queryFn: () => get<SuggestionView[]>(`/api/assistant/suggestions?status=${tab}`),
  });
  const status = useAssistantStatus();
  const qc = useQueryClient();
  const toast = useToast();
  const runInbox = useMutation({
    mutationFn: () => post<{ status: string; suggestions: number }>("/api/assistant/inbox/run"),
    onSuccess: (r) => toast(r.suggestions ? `Found ${r.suggestions} new ${r.suggestions === 1 ? "suggestion" : "suggestions"}` : "Inbox checked. Nothing new."),
    onError: () => toast("Couldn't check the inbox. Try again in a minute.", "error"),
    onSettled: () => qc.invalidateQueries({ queryKey: ["assistant-status"] }),
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Review"
        description="Changes the assistant proposes from email and the command bar. Nothing changes until you approve."
        actions={
          <Button
            variant="outline"
            onClick={() => runInbox.mutate()}
            loading={runInbox.isPending}
            disabled={!status.data?.googleConnected}
            title={status.data?.googleConnected ? undefined : "Connect Google in Settings first"}
          >
            <RefreshCw /> Check inbox now
          </Button>
        }
      />
      {status.data && !status.data.googleConnected && (
        <Alert variant="setup">
          <AlertDescription>
            <span>
              Gmail isn't connected, so the assistant can't read email or send LDA Requests.{" "}
              <Link to="/settings?page=email" className="font-medium underline underline-offset-4">Connect Google in Settings</Link>
            </span>
          </AlertDescription>
        </Alert>
      )}
      {status.data?.googleConnected && (
        <p className="text-muted-foreground text-xs">
          Inbox last checked {timeAgo(status.data.lastInboxRunAt)}.
          {status.data.lastInboxError && <span className="text-destructive"> Last check failed: {status.data.lastInboxError}</span>}{" "}
          <Link to="/settings?page=automation" className="hover:text-foreground underline underline-offset-4">Assistant settings</Link>
        </p>
      )}

      <div className="grid gap-group lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-3">
          <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
            <TabsList aria-label="Suggestion status">
              {TABS.map((t) => (
                <TabsTrigger key={t} value={t}>{TAB_LABEL[t]}</TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {list.isPending && <Skeleton className="h-24" />}
          {list.isError && <Card className="py-0"><QueryError message="Couldn't load suggestions." onRetry={() => list.refetch()} /></Card>}
          {list.data?.length === 0 && (
            <div className="rounded-card border border-dashed">
              <EmptyState icon={Inbox} title={tab === "pending" ? "All caught up" : `No ${TAB_LABEL[tab].toLowerCase()} suggestions`}>
                {tab === "pending" ? "New suggestions appear here as email arrives." : undefined}
              </EmptyState>
            </div>
          )}
          {list.data?.map((s) => <SuggestionCard key={s.id} s={s} />)}
        </div>
        <div className="space-y-4">
          <LeavingSoonCard />
          <LdaRequestsCard />
        </div>
      </div>
    </div>
  );
}
