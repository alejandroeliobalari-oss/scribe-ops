/**
 * Review Queue (owned by workstream: AI assistant). Every change the AI proposes from email
 * waits here; nothing happens until the Admin approves it (docs/adr/0006).
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Pencil, RefreshCw, X } from "lucide-react";
import type { SuggestionPayload, SuggestionView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { AssistantSettingsCard } from "@/components/assistant/assistant-settings-card";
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
  }
}

function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const b = e.body as { message?: string; error?: string } | null;
    return b?.message ?? b?.error ?? "Something went wrong";
  }
  return "Something went wrong";
}

function SuggestionCard({ s }: { s: SuggestionView }) {
  const [editing, setEditing] = useState(false);
  const approve = useMutation({
    mutationFn: (payload?: SuggestionPayload) => post(`/api/assistant/suggestions/${s.id}/approve`, payload ? { payload } : {}),
    onSuccess: () => setEditing(false),
  });
  const reject = useMutation({ mutationFn: () => post(`/api/assistant/suggestions/${s.id}/reject`) });
  const busy = approve.isPending || reject.isPending;
  const who = s.scribeName ?? s.providerName;
  const low = s.confidence !== null && s.confidence < 50;

  return (
    <Card className="gap-3 py-4">
      <CardContent className="space-y-2 px-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{KIND_LABEL[s.kind]}</Badge>
          {who && <span className="text-sm font-medium">{who}</span>}
          {s.confidence !== null && (
            <Badge variant={low ? "warning" : "outline"} title="How sure the assistant is">
              {low ? "Low confidence" : `${s.confidence}% sure`}
            </Badge>
          )}
          <span className="text-muted-foreground ml-auto text-xs">{timeAgo(s.createdAt)}</span>
        </div>
        <p className="text-sm font-medium">{s.summary}</p>
        <p className="text-muted-foreground text-sm">{describe(s.payload)}</p>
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
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {s.status === "pending" && (
              <>
                <Button size="sm" disabled={busy} onClick={() => approve.mutate(undefined)}>
                  <Check /> Approve
                </Button>
                {isEditable(s.kind) && (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(true)}>
                    <Pencil /> Edit
                  </Button>
                )}
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => reject.mutate()}>
                  <X /> Reject
                </Button>
              </>
            )}
            {s.status !== "pending" && (
              <span className="text-muted-foreground text-xs capitalize">
                {s.status} {s.decidedAt ? timeAgo(s.decidedAt) : ""}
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
  const runInbox = useMutation({
    mutationFn: () => post<{ status: string; suggestions: number }>("/api/assistant/inbox/run"),
    onSettled: () => qc.invalidateQueries({ queryKey: ["assistant-status"] }),
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Review"
        description="Changes the assistant proposes from email. Nothing changes until you approve."
        actions={
          <Button variant="outline" size="sm" onClick={() => runInbox.mutate()} disabled={runInbox.isPending || !status.data?.googleConnected}>
            <RefreshCw className={cn(runInbox.isPending && "animate-spin")} /> Check inbox now
          </Button>
        }
      />
      {status.data && !status.data.googleConnected && (
        <Alert variant="warning">
          <AlertDescription>
            Gmail isn't connected, so the assistant can't read email or send LDA Requests. Connect it in Settings.
          </AlertDescription>
        </Alert>
      )}
      {status.data?.googleConnected && (
        <p className="text-muted-foreground text-xs">
          Inbox last checked {timeAgo(status.data.lastInboxRunAt)}
          {status.data.lastInboxError ? ` · ${status.data.lastInboxError}` : ""}
          {runInbox.data ? ` · found ${runInbox.data.suggestions} new` : ""}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-3">
          <div className="flex gap-1" role="tablist">
            {TABS.map((t) => (
              <Button key={t} role="tab" aria-selected={tab === t} size="sm" variant={tab === t ? "secondary" : "ghost"} className="capitalize" onClick={() => setTab(t)}>
                {t}
              </Button>
            ))}
          </div>
          {list.isPending && <Skeleton className="h-24" />}
          {list.data?.length === 0 && (
            <p className="text-muted-foreground rounded-md border border-dashed p-6 text-center text-sm">
              {tab === "pending" ? "All caught up. New suggestions appear here as email arrives." : `No ${tab} suggestions.`}
            </p>
          )}
          {list.data?.map((s) => <SuggestionCard key={s.id} s={s} />)}
        </div>
        <div className="space-y-4">
          <LeavingSoonCard />
          <LdaRequestsCard />
          <AssistantSettingsCard />
        </div>
      </div>
    </div>
  );
}
