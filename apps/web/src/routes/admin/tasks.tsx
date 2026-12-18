/** Tasks (owned by workstream: AI assistant): the Admin's to-dos, by hand or from approved Suggestions. */
import { patientInfoMessage } from "@/lib/patient-info";
import { useRef, useState } from "react";
import { MENTION_HINT, useMentionPicker } from "@/features/manager-ai/mention-picker";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, CheckSquare, ExternalLink, Mail, MessageCircle, MessageSquarePlus, RotateCcw, Trash2, X } from "lucide-react";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import type { TaskView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { formatDate } from "@/components/assistant/api";
import { NoPatientInfo } from "@/components/no-patient-info";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { WhatsAppImport } from "@/features/whatsapp/whatsapp-import";
import { ReplyDraftButton } from "@/features/notifications/reply-draft";
import { useCan } from "@/lib/auth";

const TABS = ["open", "done", "dismissed"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { open: "Open", done: "Done", dismissed: "Dismissed" };

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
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
      toast("Task added");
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
    onSuccess: (_r, status) => toast(status === "done" ? "Task done" : status === "dismissed" ? "Task dismissed" : "Task reopened"),
  });
  const remove = useMutation({ mutationFn: () => del(`/api/tasks/${t.id}`), onSuccess: () => toast("Task deleted") });
  const overdue = t.status === "open" && t.dueDate && t.dueDate < todayIso();
  const links = [t.providerName, t.scribeName].filter(Boolean).join(" · ");

  return (
    <div className="flex items-start gap-stack px-4 py-3">
      {t.status === "open" ? (
        <Button variant="outline" size="icon-sm" className="shrink-0" aria-label={`Complete ${t.title}`} onClick={() => update.mutate("done")}>
          <Check />
        </Button>
      ) : (
        <Button variant="ghost" size="icon-sm" className="shrink-0" aria-label={`Reopen ${t.title}`} onClick={() => update.mutate("open")}>
          <RotateCcw />
        </Button>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-stack">
          <span className={t.status === "open" ? "font-medium" : t.status === "done" ? "text-muted-foreground line-through" : "text-muted-foreground"}>{t.title}</span>
          {t.source === "email" && (
            <Badge variant="outline">
              <Mail /> From email
            </Badge>
          )}
          {t.source === "whatsapp" && (
            <Badge variant="outline">
              <MessageCircle /> From WhatsApp
            </Badge>
          )}
          {t.source === "change_request" && (
            <Badge variant="outline">
              <MessageSquarePlus /> Change request{t.createdByName ? ` from ${t.createdByName}` : ""}
            </Badge>
          )}
          {t.dueDate && <Badge variant={overdue ? "warning" : "secondary"}>{overdue ? "Overdue since" : "Due"} {formatDate(t.dueDate)}</Badge>}
        </div>
        {t.details && <p className="mt-0.5 text-sm whitespace-pre-line">{t.details}</p>}
        {t.source === "whatsapp" && <ReplyDraftButton taskId={t.id} />}
        <div className="text-muted-foreground mt-0.5 flex flex-wrap gap-stack text-xs">
          {links && <span>{links}</span>}
          {t.gmailMessageId && (
            <a className="text-primary inline-flex items-center gap-inner hover:underline" href={`https://mail.google.com/mail/u/0/#all/${t.gmailMessageId}`} target="_blank" rel="noreferrer">
              Open email <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      </div>
      {t.status === "open" ? (
        <Button variant="ghost" size="icon-sm" aria-label={`Dismiss ${t.title}`} onClick={() => update.mutate("dismissed")}>
          <X />
        </Button>
      ) : (
        <Button variant="ghost" size="icon-sm" aria-label={`Delete ${t.title}`} onClick={async () => (await confirm({ title: "Delete this task?", description: t.title, confirmLabel: "Delete task", destructive: true })) && remove.mutate()}>
          <Trash2 />
        </Button>
      )}
    </div>
  );
}

export function TasksPage() {
  const canReview = useCan("edit_directory");
  const [tab, setTab] = useState<Tab>("open");
  const [whatsapp, setWhatsapp] = useState(false);
  const tasks = useQuery({ queryKey: liveKey("task", tab), queryFn: () => get<TaskView[]>(`/api/tasks?status=${tab}`) });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Tasks"
        description={
          canReview
            ? "Your to-dos. Tasks the assistant finds in email land here once you approve them in Review, shift requests you share from WhatsApp land here directly, and Chief Scribes' change requests land here too."
            : "Your to-dos for your divisions, shift requests you share from WhatsApp, and the change requests you've sent."
        }
        actions={
          <Button variant={whatsapp ? "secondary" : "outline"} aria-expanded={whatsapp} onClick={() => setWhatsapp((v) => !v)}>
            <MessageCircle /> Add from WhatsApp
          </Button>
        }
      />
      {whatsapp && <WhatsAppImport />}
      <NewTaskForm />
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList aria-label="Task status">
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t}>{TAB_LABEL[t]}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Card className="py-0" role="tabpanel" aria-label={TAB_LABEL[tab]}>
        <CardContent className="divide-y px-0">
          {tasks.isPending && <Skeleton className="m-4 h-6" />}
          {tasks.isError && <QueryError message="Couldn't load tasks." onRetry={() => tasks.refetch()} />}
          {tasks.data?.length === 0 && (
            <EmptyState icon={CheckSquare} title={tab === "open" ? "Nothing to do" : `No ${TAB_LABEL[tab].toLowerCase()} tasks`}>
              {tab === "open" ? "Add one above, or approve a task the assistant found in Review." : undefined}
            </EmptyState>
          )}
          {tasks.data?.map((t) => <TaskRow key={t.id} t={t} />)}
        </CardContent>
      </Card>
    </div>
  );
}
