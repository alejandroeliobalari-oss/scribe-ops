/**
 * Tasks (owned by workstream: AI assistant): the Admin's to-dos, by hand or from approved Suggestions.
 * Round 3 (W5): each row shows where it came from, a due chip (Today, Tomorrow, Overdue 2 days:
 * FLO8) and Done and Snooze without opening it (CVG17). Snooze moves the due date to tomorrow.
 */
import { patientInfoMessage } from "@/lib/patient-info";
import { useRef, useState } from "react";
import { Link } from "react-router";
import { MENTION_HINT, useMentionPicker } from "@/features/manager-ai/mention-picker";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlarmClock, Check, CheckSquare, ExternalLink, Hand, Mail, MessageCircle, MessageSquarePlus, MessagesSquare, RotateCcw, Trash2, X, Zap } from "lucide-react";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Tabs, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import type { TaskView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { NoPatientInfo } from "@/components/no-patient-info";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { useLeaving } from "@/lib/leaving";
import { cn } from "@/lib/utils";
import { WhatsAppImport } from "@/features/whatsapp/whatsapp-import";
import { ReplyDraftButton } from "@/features/notifications/reply-draft";
import { useCan } from "@/lib/auth";

const TABS = ["open", "done", "dismissed"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { open: "Open", done: "Done", dismissed: "Dismissed" };

function todayIso(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** FLO8: "Overdue 2 days", "Today", "Tomorrow", "Fri", or "Dec 30". */
export function dueChip(due: string, today = todayIso()): { label: string; variant: "attention" | "secondary" | "outline" } {
  const d = daysBetween(today, due);
  if (d < 0) return { label: d === -1 ? "Overdue 1 day" : `Overdue ${-d} days`, variant: "attention" };
  if (d === 0) return { label: "Due today", variant: "attention" };
  if (d === 1) return { label: "Due tomorrow", variant: "secondary" };
  const date = new Date(`${due}T12:00:00Z`);
  const opts: Intl.DateTimeFormatOptions = d < 7 ? { weekday: "long", timeZone: "UTC" } : { month: "short", day: "numeric", timeZone: "UTC" };
  return { label: `Due ${date.toLocaleDateString("en-US", opts)}`, variant: "outline" };
}

/** Where a Task came from (CVG17). */
function SourceTag({ t }: { t: TaskView }) {
  const [Icon, text] =
    t.source === "email" ? [Mail, "From email"]
    : t.source === "whatsapp" ? [MessageCircle, "From WhatsApp"]
    : t.source === "change_request" ? [MessageSquarePlus, `Change request${t.createdByName ? ` from ${t.createdByName}` : ""}`]
    : t.source === "feedback" ? [MessagesSquare, `Feedback${t.scribeName ? ` from ${t.scribeName}` : " from a scribe"}`]
    : t.source === "rule" ? [Zap, "From your rule"]
    : [Hand, t.createdByName ? `Added by ${t.createdByName}` : "Added by hand"];
  return (
    <Badge variant="outline">
      <Icon /> {text}
    </Badge>
  );
}

function NewTaskForm() {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [due, setDue] = useState("");
  const detailsRef = useRef<HTMLTextAreaElement>(null);
  // Mention a manager (COM5): "@Dana" in the details tells Dana and lets them see the Task.
  const mention = useMentionPicker(details, setDetails, detailsRef, "textarea");
  const toast = useToast();
  const create = useMutation({
    mutationFn: () => post("/api/tasks", { title: title.trim(), details: details.trim() || undefined, dueDate: due || null }),
    onSuccess: () => {
      toast("Task added.");
      setTitle("");
      setDetails("");
      setDue("");
      setOpen(false);
    },
  });
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) create.mutate();
      }}
    >
      <div className="flex flex-wrap items-end gap-stack">
        <div className="grid min-w-0 flex-1 basis-60 gap-inner sm:max-w-md">
          <Label htmlFor="task-title" className="sr-only">New task</Label>
          <Input
            id="task-title"
            placeholder="Add a task, e.g. Call Dr. Patel about Friday"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onFocus={() => setOpen(true)}
            onKeyDown={(e) => e.key === "Escape" && !title && setOpen(false)}
          />
        </div>
        <div className="flex items-center gap-inner">
          <Label htmlFor="task-due" className="text-muted-foreground font-normal">Due</Label>
          <Input id="task-due" type="date" value={due} min={todayIso()} onChange={(e) => setDue(e.target.value)} className="w-40" />
        </div>
        <Button type="submit" disabled={!title.trim()} loading={create.isPending}>Add task</Button>
      </div>
      {open && (
        <div className="max-w-form space-y-2">
          <NoPatientInfo value={`${title}\n${details}`} />
          <div className="relative">
            <Textarea
              ref={detailsRef}
              {...mention.fieldProps}
              aria-label="Details (optional)"
              aria-describedby="task-mention-hint"
              placeholder="Details (optional). Type @ to mention a manager."
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              onKeyDown={(e) => mention.onKeyDown(e)}
            />
            {mention.popup}
          </div>
          <p id="task-mention-hint" className="text-muted-foreground text-xs">{MENTION_HINT} They're told, and can see the task.</p>
        </div>
      )}
      {create.isError && <p role="alert" className="text-destructive text-sm">{patientInfoMessage(create.error) ?? "Couldn't add the task. Try again."}</p>}
    </form>
  );
}

function TaskRow({ t }: { t: TaskView }) {
  const toast = useToast();
  const confirm = useConfirm();
  const update = useMutation({
    mutationFn: (status: Tab) => patch(`/api/tasks/${t.id}`, { status }),
    onSuccess: (_r, status) => toast(status === "done" ? "Task done." : status === "dismissed" ? "Task dismissed." : "Task reopened."),
  });
  const snooze = useMutation({
    mutationFn: () => patch(`/api/tasks/${t.id}`, { dueDate: todayIso(1) }),
    onSuccess: () => toast("Task snoozed until tomorrow."),
  });
  const remove = useMutation({ mutationFn: () => del(`/api/tasks/${t.id}`), onSuccess: () => toast("Task deleted.") });
  const due = t.status === "open" && t.dueDate ? dueChip(t.dueDate) : null;
  const links = [t.providerName, t.scribeName].filter(Boolean).join(" · ");
  const busy = update.isPending || snooze.isPending;

  return (
    <div className="flex flex-col gap-stack px-4 py-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-stack">
          <span className={t.status === "open" ? "font-medium" : t.status === "done" ? "text-muted-foreground line-through" : "text-muted-foreground"}>{t.title}</span>
          {due && <Badge variant={due.variant}>{due.label}</Badge>}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-inner">
          <SourceTag t={t} />
          {links && <span className="text-muted-foreground text-xs">{links}</span>}
        </div>
        {t.details && <p className="mt-1 text-sm whitespace-pre-line">{t.details}</p>}
        {t.source === "whatsapp" && <ReplyDraftButton taskId={t.id} />}
        {t.gmailMessageId && (
          <a className="text-link mt-0.5 inline-flex items-center gap-inner text-xs hover:underline" href={`https://mail.google.com/mail/u/0/#all/${t.gmailMessageId}`} target="_blank" rel="noreferrer">
            Open email <ExternalLink className="size-3" />
          </a>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-inner">
        {t.status === "open" ? (
          <>
            <Button size="sm" variant="outline" disabled={busy} loading={update.isPending && update.variables === "done"} onClick={() => update.mutate("done")} aria-label={`Done: ${t.title}`}>
              <Check /> Done
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} loading={snooze.isPending} onClick={() => snooze.mutate()} aria-label={`Snooze until tomorrow: ${t.title}`}>
              <AlarmClock /> Snooze
            </Button>
            <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={`Dismiss ${t.title}`} onClick={() => update.mutate("dismissed")}>
              <X />
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={() => update.mutate("open")} aria-label={`Reopen ${t.title}`}>
              <RotateCcw /> Reopen
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label={`Delete ${t.title}`} onClick={async () => (await confirm({ title: `Delete “${t.title}”?`, description: "It's gone for everyone. This can't be undone.", confirmLabel: "Delete task", destructive: true })) && remove.mutate()}>
              <Trash2 />
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export function TasksPage() {
  const canReview = useCan("edit_directory");
  const [tab, setTab] = useState<Tab>("open");
  const [whatsapp, setWhatsapp] = useState(false);
  const tasks = useQuery({ queryKey: liveKey("task", tab), queryFn: () => get<TaskView[]>(`/api/tasks?status=${tab}`) });
  // MOT4: a task marked done or dismissed folds away instead of the list jumping.
  const rows = useLeaving(tasks.data, (t) => t.id, { resetKey: tab });
  const open = useQuery({ queryKey: liveKey("task", "open"), queryFn: () => get<TaskView[]>("/api/tasks?status=open") });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Tasks"
        description={
          canReview
            ? "Work through your to-dos. Each task says what created it."
            : "Work through your to-dos for your divisions, including the change requests you've sent."
        }
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/tasks/rules">
                <Zap /> Task rules
              </Link>
            </Button>
            <Button variant={whatsapp ? "secondary" : "outline"} aria-expanded={whatsapp} onClick={() => setWhatsapp((v) => !v)}>
              <MessageCircle /> Add from WhatsApp
            </Button>
          </>
        }
      />
      {whatsapp && <WhatsAppImport />}
      <NewTaskForm />
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList aria-label="Task status">
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t}>
              {TAB_LABEL[t]}
              {t === "open" && !!open.data?.length && <TabsCount>{open.data.length}</TabsCount>}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Card className="max-w-row py-0" role="tabpanel" aria-label={TAB_LABEL[tab]}>
        <CardContent className="divide-y px-0">
          {tasks.isPending && <Skeleton className="m-4 h-6" />}
          {tasks.isError && <QueryError message="Couldn't load tasks." onRetry={() => tasks.refetch()} />}
          {tasks.data?.length === 0 && (
            <EmptyState icon={CheckSquare} title={tab === "open" ? "No open tasks" : `No ${TAB_LABEL[tab].toLowerCase()} tasks`}>
              {tab === "open" ? "Add one above, or approve a task the assistant found in Suggested changes." : undefined}
            </EmptyState>
          )}
          {rows.map(({ item: t, leaving }) => (
            <div key={t.id} className={cn(leaving && "collapse-out")} aria-hidden={leaving || undefined} inert={leaving || undefined}>
              <TaskRow t={t} />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
