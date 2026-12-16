/** Tasks (owned by workstream: AI assistant): the Admin's to-dos, by hand or from approved Suggestions. */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, ExternalLink, Mail, RotateCcw, Trash2, X } from "lucide-react";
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

const TABS = ["open", "done", "dismissed"] as const;
type Tab = (typeof TABS)[number];

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function NewTaskForm() {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [due, setDue] = useState("");
  const create = useMutation({
    mutationFn: () => post("/api/tasks", { title: title.trim(), details: details.trim() || undefined, dueDate: due || null }),
    onSuccess: () => {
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
      <div className="flex gap-2">
        <Input placeholder="New task" value={title} onChange={(e) => setTitle(e.target.value)} onFocus={() => setOpen(true)} className="max-w-md" />
        <Input type="date" value={due} onChange={(e) => setDue(e.target.value)} className="w-40" aria-label="Due date" />
        <Button type="submit" disabled={create.isPending || !title.trim()}>Add task</Button>
      </div>
      {open && (
        <div className="max-w-xl space-y-2">
          <NoPatientInfo />
          <Textarea placeholder="Details (optional)" value={details} onChange={(e) => setDetails(e.target.value)} />
        </div>
      )}
    </form>
  );
}

function TaskRow({ t }: { t: TaskView }) {
  const update = useMutation({ mutationFn: (status: Tab) => patch(`/api/tasks/${t.id}`, { status }) });
  const remove = useMutation({ mutationFn: () => del(`/api/tasks/${t.id}`) });
  const overdue = t.status === "open" && t.dueDate && t.dueDate < todayIso();
  const links = [t.providerName, t.scribeName].filter(Boolean).join(" · ");

  return (
    <div className="flex items-start gap-3 px-4 py-3">
      {t.status === "open" ? (
        <Button variant="outline" size="icon" className="size-7 shrink-0" aria-label={`Complete ${t.title}`} onClick={() => update.mutate("done")}>
          <Check />
        </Button>
      ) : (
        <Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={`Reopen ${t.title}`} onClick={() => update.mutate("open")}>
          <RotateCcw />
        </Button>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={t.status === "open" ? "font-medium" : "text-muted-foreground line-through"}>{t.title}</span>
          {t.source === "email" && (
            <Badge variant="outline">
              <Mail /> From email
            </Badge>
          )}
          {t.dueDate && <Badge variant={overdue ? "warning" : "secondary"}>{overdue ? "Overdue" : "Due"} {formatDate(t.dueDate)}</Badge>}
        </div>
        {t.details && <p className="text-muted-foreground mt-0.5 text-sm whitespace-pre-line">{t.details}</p>}
        <div className="text-muted-foreground mt-0.5 flex flex-wrap gap-3 text-xs">
          {links && <span>{links}</span>}
          {t.gmailMessageId && (
            <a className="text-primary inline-flex items-center gap-1 hover:underline" href={`https://mail.google.com/mail/u/0/#all/${t.gmailMessageId}`} target="_blank" rel="noreferrer">
              Open email <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      </div>
      {t.status === "open" ? (
        <Button variant="ghost" size="icon" className="size-7" aria-label={`Dismiss ${t.title}`} onClick={() => update.mutate("dismissed")}>
          <X />
        </Button>
      ) : (
        <Button variant="ghost" size="icon" className="size-7" aria-label={`Delete ${t.title}`} onClick={() => remove.mutate()}>
          <Trash2 />
        </Button>
      )}
    </div>
  );
}

export function TasksPage() {
  const [tab, setTab] = useState<Tab>("open");
  const tasks = useQuery({ queryKey: liveKey("task", tab), queryFn: () => get<TaskView[]>(`/api/tasks?status=${tab}`) });

  return (
    <div className="space-y-4">
      <PageHeader title="Tasks" description="Your to-dos. Tasks from email appear after you approve them in Review." />
      <NewTaskForm />
      <div className="flex gap-1" role="tablist">
        {TABS.map((t) => (
          <Button key={t} role="tab" aria-selected={tab === t} size="sm" variant={tab === t ? "secondary" : "ghost"} className="capitalize" onClick={() => setTab(t)}>
            {t}
          </Button>
        ))}
      </div>
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {tasks.isPending && <Skeleton className="m-4 h-6" />}
          {tasks.data?.length === 0 && <p className="text-muted-foreground p-4 text-sm">{tab === "open" ? "Nothing to do." : `No ${tab} tasks.`}</p>}
          {tasks.data?.map((t) => <TaskRow key={t.id} t={t} />)}
        </CardContent>
      </Card>
    </div>
  );
}
