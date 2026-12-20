/**
 * Tasks (owned by workstream: AI assistant): the Admin's to-dos, by hand or from approved Suggestions.
 * Round 3 (W5): each row shows where it came from, a due chip (Today, Tomorrow, Overdue 2 days:
 * FLO8) and Done and Snooze without opening it (CVG17). Snooze moves the due date to tomorrow.
 * Task age: each open Task shows how long it has been open, live, and warns at 24 and 48 hours
 * (packages/shared/src/task-age.ts). Done Tasks show how long they took.
 * Deadlines: a due date with an optional time; the chip turns amber on the day and red once it
 * passes. Senior roles can give a Task to a Chief Scribe (or the Senior Chief) with a deadline.
 */
import { useRevealMore } from "@/lib/long-list";
import { RevealMore } from "@/components/reveal-more";
import { patientInfoMessage } from "@/lib/patient-info";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { MENTION_HINT, useMentionPicker } from "@/features/manager-ai/mention-picker";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowUpNarrowWide, CalendarClock, Check, CheckSquare, ExternalLink, Hand, Hourglass, Mail, Pencil, Plus, UserRoundCheck, MessageCircle, MessageSquarePlus, MessagesSquare, MessageSquareText, RotateCcw, Sparkles, Stethoscope, ThumbsUp, Trash2, X, Zap } from "lucide-react";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Tabs, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { deadlineChip, durationLabel, taskAge, TASK_LATE_HOURS, TASK_WARN_HOURS, type TaskView } from "@scribe-ops/shared";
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
import { useCan, useMe } from "@/lib/auth";
import { useMentionable } from "@/features/manager-ai/api";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ChangedMark, ChangedProvider, ChangesSince } from "@/features/follow-up/changes";
import { SnoozeButton, SnoozedNote, useSnoozedKeys } from "@/features/follow-up/snooze";
import { orgToday, orgZone } from "@/lib/org-zone";

const TABS = ["open", "snoozed", "done", "dismissed"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { open: "Open", snoozed: "Snoozed", done: "Done", dismissed: "Dismissed" };
/** The API status a tab lists: Snoozed tasks are open ones I snoozed (EVE9). */
const statusOf = (tab: Tab) => (tab === "snoozed" ? "open" : tab);

function todayIso(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The clock, ticking every 30 seconds, so open Tasks' ages run live. */
function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

/** "Open 5 h", then amber "Open 1 day 3 h · over 24 hours" and red "Open 2 days · over 48 hours". */
export function ageChip(t: Pick<TaskView, "createdAt" | "dueDate">, now: number, today = todayIso()) {
  const age = taskAge(t.createdAt, new Date(now), t.dueDate, today);
  const warn = age.level === 2 ? ` · over ${TASK_LATE_HOURS} hours` : age.level === 1 ? ` · over ${TASK_WARN_HOURS} hours` : "";
  const variant = age.level === 2 ? ("callout" as const) : age.level === 1 ? ("attention" as const) : ("outline" as const);
  return { level: age.level, label: `${age.label}${warn}`, variant };
}

/** "2 tasks open over 48 hours and 1 over 24 hours", "1 task open over 24 hours". */
export function ageSummary(late: number, warn: number) {
  const tasks = (n: number) => `${n} task${n === 1 ? "" : "s"} open`;
  if (late && warn) return `${tasks(late)} over ${TASK_LATE_HOURS} hours and ${warn} over ${TASK_WARN_HOURS} hours`;
  return late ? `${tasks(late)} over ${TASK_LATE_HOURS} hours` : `${tasks(warn)} over ${TASK_WARN_HOURS} hours`;
}

/** The deadline chip: amber on the day (or within a day of a timed deadline), red once it passes. */
export function deadlineBadge(t: Pick<TaskView, "dueDate" | "dueTime">, now: number) {
  if (!t.dueDate) return null;
  const c = deadlineChip(t.dueDate, t.dueTime, new Date(now), orgToday(new Date(now)), orgZone());
  return { ...c, variant: c.level === 2 ? ("callout" as const) : c.level === 1 ? ("attention" as const) : ("outline" as const) };
}

/** Senior roles give Tasks to Chief Scribes and the Senior Chief (Ale, 2026-12-18). */
function useAssignees() {
  const me = useMe();
  const senior = me.permissions.includes("assign_tasks");
  const people = useMentionable(senior);
  return {
    senior,
    options: (people.data ?? []).filter((p) => p.userId !== me.userId && (p.role === "chief_scribe" || p.role === "senior_chief")),
  };
}

function AssigneeSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const { options } = useAssignees();
  return (
    <div className="flex items-center gap-inner">
      <Label htmlFor={id} className="text-muted-foreground font-normal">For</Label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} className="w-48">
        <NativeSelectOption value="">Me</NativeSelectOption>
        {options.map((p) => (
          <NativeSelectOption key={p.userId} value={p.userId}>
            {p.name}
            {p.role === "senior_chief" ? " (Senior Chief)" : ""}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  );
}

function DeadlineFields({ idPrefix, date, time, onDate, onTime }: { idPrefix: string; date: string; time: string; onDate: (v: string) => void; onTime: (v: string) => void }) {
  return (
    <>
      <div className="flex items-center gap-inner">
        <Label htmlFor={`${idPrefix}-due`} className="text-muted-foreground font-normal">Due</Label>
        <Input id={`${idPrefix}-due`} type="date" value={date} min={todayIso()} onChange={(e) => onDate(e.target.value)} className="w-40" />
      </div>
      <div className="flex items-center gap-inner">
        <Label htmlFor={`${idPrefix}-time`} className="text-muted-foreground font-normal">by</Label>
        <Input id={`${idPrefix}-time`} type="time" value={time} disabled={!date} onChange={(e) => onTime(e.target.value)} className="w-32" aria-describedby={`${idPrefix}-time-hint`} />
        <span id={`${idPrefix}-time-hint`} className="sr-only">Optional. With no time, it's due by the end of the day.</span>
      </div>
    </>
  );
}

/** Change a Task's deadline, and (senior roles) who it's for. */
function EditTask({ t, onDone }: { t: TaskView; onDone: () => void }) {
  const toast = useToast();
  const { senior } = useAssignees();
  const [date, setDate] = useState(t.dueDate ?? "");
  const [time, setTime] = useState(t.dueTime ?? "");
  const [who, setWho] = useState(t.assignedTo ?? "");
  const [reason, setReason] = useState("");
  const me = useMe();
  // Given this Task by someone else: moving its deadline needs a reason, which they're sent (Ale, 2026-12-18).
  const givenToMe = !!t.assignedBy && t.assignedTo === me.userId && t.assignedBy !== me.userId;
  const moved = (date || null) !== (t.dueDate ?? null) || ((date && time) || null) !== (t.dueTime ?? null);
  const needsReason = givenToMe && moved;
  const save = useMutation({
    mutationFn: () =>
      patch(`/api/tasks/${t.id}`, {
        dueDate: date || null,
        dueTime: date && time ? time : null,
        ...(senior ? { assignedTo: who || null } : {}),
        ...(needsReason ? { deadlineReason: reason.trim() } : {}),
      }),
    onSuccess: () => {
      toast(needsReason ? `Deadline moved. ${t.assignedByName ?? "Whoever gave you this task"} was told why.` : "Task saved.");
      onDone();
    },
  });
  return (
    <form
      className="mt-2 flex flex-wrap items-end gap-stack"
      aria-label={`Edit ${t.title}`}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <DeadlineFields idPrefix={`edit-${t.id}`} date={date} time={time} onDate={setDate} onTime={setTime} />
      {senior && <AssigneeSelect id={`edit-${t.id}-for`} value={who} onChange={setWho} />}
      {needsReason && (
        <div className="grid w-full max-w-form gap-inner">
          <Label htmlFor={`edit-${t.id}-reason`}>Why are you moving the deadline?</Label>
          <Textarea id={`edit-${t.id}-reason`} required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} aria-describedby={`edit-${t.id}-reason-hint`} />
          <p id={`edit-${t.id}-reason-hint`} className="text-muted-foreground text-xs">
            {t.assignedByName ?? "Whoever gave you this task"} gave you this task, so they'll get your reason.
          </p>
        </div>
      )}
      <Button type="submit" size="sm" loading={save.isPending} disabled={needsReason && !reason.trim()}>Save</Button>
      <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      {save.isError && <p role="alert" className="text-destructive w-full text-sm">Couldn't save the task. Try again.</p>}
    </form>
  );
}

/** Where a Task came from (CVG17). */
function SourceTag({ t }: { t: TaskView }) {
  const [Icon, text] =
    t.source === "email" ? [Mail, "From email"]
    : t.source === "whatsapp" ? [MessageCircle, "From WhatsApp"]
    : t.source === "change_request" ? [MessageSquarePlus, `Change request${t.createdByName ? ` from ${t.createdByName}` : ""}`]
    : t.source === "feedback" ? [MessagesSquare, `Feedback${t.scribeName ? ` from ${t.scribeName}` : " from a scribe"}`]
    : t.source === "rule" ? [Zap, "From your rule"]
    : t.source === "chat" ? [MessageSquareText, `From chat${t.scribeName ? ` with ${t.scribeName}` : ""}`]
    : t.source === "provider_portal" ? [Stethoscope, `From ${t.providerName ? `${t.providerName}'s team` : "a provider's team"}`]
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
  const [dueTime, setDueTime] = useState("");
  const [assignTo, setAssignTo] = useState("");
  const { senior } = useAssignees();
  const detailsRef = useRef<HTMLTextAreaElement>(null);
  // Mention a manager (COM5): "@Dana" in the details tells Dana and lets them see the Task.
  const mention = useMentionPicker(details, setDetails, detailsRef, "textarea");
  const toast = useToast();
  const create = useMutation({
    mutationFn: () => post("/api/tasks", { title: title.trim(), details: details.trim() || undefined, dueDate: due || null, dueTime: due && dueTime ? dueTime : null, assignedTo: assignTo || null }),
    onSuccess: () => {
      toast("Task added.");
      reset();
    },
  });
  const reset = () => {
    setTitle("");
    setDetails("");
    setDue("");
    setDueTime("");
    setAssignTo("");
    setOpen(false);
  };
  // F2: quick add is the last row of the list (Todoist style). It opens with details, the deadline and who it's for.
  return (
    <form
      aria-label="Add a task"
      className="space-y-2 px-4 py-2.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) create.mutate();
      }}
    >
      <div className="flex items-center gap-stack">
        <Plus className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <Label htmlFor="task-title" className="sr-only">New task</Label>
        <Input
          id="task-title"
          placeholder="Add a task, e.g. Call Dr. Patel about Friday"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => e.key === "Escape" && !title && !details && setOpen(false)}
          className="min-w-0 flex-1"
        />
      </div>
      {open && (
        <div className="space-y-2 sm:pl-6">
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
          <div className="flex flex-wrap items-center gap-stack">
            <DeadlineFields idPrefix="task" date={due} time={dueTime} onDate={setDue} onTime={setDueTime} />
            {senior && <AssigneeSelect id="task-for" value={assignTo} onChange={setAssignTo} />}
            <div className="flex gap-inner sm:ml-auto">
              <Button type="button" variant="ghost" onClick={reset}>Cancel</Button>
              <Button type="submit" disabled={!title.trim()} loading={create.isPending}>Add task</Button>
            </div>
          </div>
        </div>
      )}
      {create.isError && <p role="alert" className="text-destructive text-sm">{patientInfoMessage(create.error) ?? "Couldn't add the task. Try again."}</p>}
    </form>
  );
}

function TaskRow({ t, now }: { t: TaskView; now: number }) {
  const toast = useToast();
  const confirm = useConfirm();
  const update = useMutation({
    mutationFn: (status: Tab) => patch(`/api/tasks/${t.id}`, { status }),
    onSuccess: (_r, status) => toast(status === "done" ? "Task done." : status === "dismissed" ? "Task dismissed." : "Task reopened."),
  });
  const remove = useMutation({ mutationFn: () => del(`/api/tasks/${t.id}`), onSuccess: () => toast("Task deleted.") });
  // A task AI wrote waits for a person to keep it or dismiss it.
  const keep = useMutation({ mutationFn: () => patch(`/api/tasks/${t.id}`, { aiReview: false }), onSuccess: () => toast("Task kept.") });
  const review = t.status === "open" && !!t.aiReview;
  const me = useMe();
  const [editing, setEditing] = useState(false);
  const due = t.status === "open" ? deadlineBadge(t, now) : null;
  const assigned =
    !t.assignedTo ? null
    : t.assignedTo === me.userId ? `Assigned to you${t.assignedByName ? ` by ${t.assignedByName}` : ""}`
    : `Assigned to ${t.assignedToName ?? "a chief"}`;
  const age = t.status === "open" ? ageChip(t, now) : null;
  const took = t.status === "done" && t.completedAt ? durationLabel(Date.parse(t.completedAt) - Date.parse(t.createdAt)) : null;
  const links = [t.providerName, t.scribeName].filter(Boolean).join(" · ");
  const busy = update.isPending || keep.isPending;
  const snoozed = useSnoozedKeys().get(`task:${t.id}`);

  return (
    <div className="flex flex-col gap-stack px-4 py-3 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-stack">
          <span className={t.status === "open" ? "font-medium" : t.status === "done" ? "text-muted-foreground line-through" : "text-muted-foreground"}>{t.title}</span>
          {due && (
            <Badge variant={due.variant}>
              <CalendarClock aria-hidden /> {due.label}
            </Badge>
          )}
          {age && (
            <Badge variant={age.variant} className={age.level ? undefined : "text-muted-foreground font-normal"} title={`Added ${new Date(t.createdAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`}>
              <Hourglass aria-hidden /> {age.label}
            </Badge>
          )}
          {took && <span className="text-muted-foreground text-xs">Done in {took}</span>}
          <ChangedMark id={t.id} />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-inner">
          <SourceTag t={t} />
          {review && (
            <Badge variant="brand" title="AI made this task. Keep it or dismiss it.">
              <Sparkles aria-hidden /> AI: keep or dismiss
            </Badge>
          )}
          {assigned && (
            <Badge variant="brand">
              <UserRoundCheck aria-hidden /> {assigned}
            </Badge>
          )}
          {links && <span className="text-muted-foreground text-xs">{links}</span>}
        </div>
        {t.details && <p className="mt-1 text-sm whitespace-pre-line">{t.details}</p>}
        {t.deadlineReason && (
          <p className="text-muted-foreground mt-1 text-xs">
            {t.deadlineMovedByName ?? "The assignee"} moved the deadline: “{t.deadlineReason}”
          </p>
        )}
        {editing && <EditTask t={t} onDone={() => setEditing(false)} />}
        {t.source === "whatsapp" && <ReplyDraftButton taskId={t.id} />}
        {t.gmailMessageId && (
          <a className="text-link mt-0.5 inline-flex items-center gap-inner text-xs hover:underline" href={`https://mail.google.com/mail/u/0/#all/${t.gmailMessageId}`} target="_blank" rel="noreferrer">
            Open email <ExternalLink className="size-3" />
          </a>
        )}
        {t.chatChannelId && (
          <Link className="text-link mt-0.5 inline-flex items-center gap-inner text-xs hover:underline" to={`/chat/${t.chatChannelId}`}>
            Open in chat <MessageSquareText className="size-3" />
          </Link>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap gap-inner">
        {review && (
          <>
            <Button size="sm" disabled={busy} loading={keep.isPending} onClick={() => keep.mutate()} aria-label={`Keep: ${t.title}`}>
              <ThumbsUp /> Keep
            </Button>
            <Button size="sm" variant="outline" disabled={busy} loading={update.isPending && update.variables === "dismissed"} onClick={() => update.mutate("dismissed")} aria-label={`Dismiss: ${t.title}`}>
              <X /> Dismiss
            </Button>
          </>
        )}
        {t.status === "open" ? (
          <>
            <Button size="sm" variant="outline" disabled={busy} loading={update.isPending && update.variables === "done"} onClick={() => update.mutate("done")} aria-label={`Done: ${t.title}`}>
              <Check /> Done
            </Button>
            {/* Snoozing hides it from my list only (EVE9); the deadline stays, so tasks given to me can be snoozed too. */}
            {snoozed ? <SnoozedNote snooze={snoozed} /> : <SnoozeButton target={{ itemType: "task", itemId: t.id, title: t.title.slice(0, 160), link: `/tasks?task=${t.id}` }} />}
            <Button size="icon-sm" variant="ghost" disabled={busy} aria-expanded={editing} aria-label={`Change deadline: ${t.title}`} title="Change deadline or who it's for" onClick={() => setEditing((v) => !v)}>
              <Pencil />
            </Button>
            {!review && (
              <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={`Dismiss ${t.title}`} onClick={() => update.mutate("dismissed")}>
                <X />
              </Button>
            )}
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
  return (
    <ChangedProvider page="tasks">
      <Tasks />
    </ChangedProvider>
  );
}

function Tasks() {
  const canReview = useCan("edit_directory");
  const [tab, setTab] = useState<Tab>("open");
  const [whatsapp, setWhatsapp] = useState(false);
  const tasks = useQuery({ queryKey: liveKey("task", statusOf(tab)), queryFn: () => get<TaskView[]>(`/api/tasks?status=${statusOf(tab)}`) });
  const snoozed = useSnoozedKeys();
  // MOT4: a task marked done or dismissed folds away instead of the list jumping.
  const openAll = useQuery({ queryKey: liveKey("task", "open"), queryFn: () => get<TaskView[]>("/api/tasks?status=open") });
  const open = { ...openAll, data: openAll.data?.filter((t) => !snoozed.has(`task:${t.id}`)) };
  const snoozedCount = (openAll.data ?? []).length - (open.data ?? []).length;
  const now = useNow();
  const [oldestFirst, setOldestFirst] = useState(false);
  const me = useMe();
  const senior = me.permissions.includes("assign_tasks");
  const [show, setShow] = useState<"all" | "mine" | "assigned" | "ai">("all");
  const sorted = useMemo(() => {
    let list = tasks.data;
    if (list && tab === "open") list = list.filter((t) => !snoozed.has(`task:${t.id}`));
    if (list && tab === "snoozed") list = list.filter((t) => snoozed.has(`task:${t.id}`));
    // "For me": given to me, or mine and not given to anyone. "I assigned": given to someone by me.
    if (list && show === "mine") list = list.filter((t) => t.assignedTo === me.userId || (!t.assignedTo && t.createdBy === me.userId));
    if (list && show === "assigned") list = list.filter((t) => t.assignedBy === me.userId && t.assignedTo !== me.userId);
    if (list && show === "ai") list = list.filter((t) => t.aiReview);
    return tab === "open" && oldestFirst && list ? [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt)) : list;
  }, [tab, oldestFirst, tasks.data, show, me.userId, snoozed]);
  const rows = useLeaving(sorted, (t) => t.id, { resetKey: tab });
  const reveal = useRevealMore(rows.length);
  const levels = (open.data ?? []).map((t) => ageChip(t, now).level);
  const late = levels.filter((l) => l === 2).length;
  const missed = (open.data ?? []).filter((t) => deadlineBadge(t, now)?.level === 2).length;
  const warn = levels.filter((l) => l === 1).length;
  const toReview = (open.data ?? []).filter((t) => t.aiReview).length;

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
      <ChangesSince />
      {whatsapp && <WhatsAppImport />}
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList aria-label="Task status">
          {TABS.map((t) => (
            <TabsTrigger key={t} value={t}>
              {TAB_LABEL[t]}
              {t === "open" && !!open.data?.length && <TabsCount>{open.data.length}</TabsCount>}
              {t === "snoozed" && snoozedCount > 0 && <TabsCount>{snoozedCount}</TabsCount>}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {tab === "open" && !!open.data?.length && (
        <div className="flex flex-wrap items-center gap-stack text-sm">
          {missed > 0 && (
            <p role="status" className="flex items-center gap-inner">
              <CalendarClock className="text-status-callout-foreground size-4" aria-hidden />
              {missed} task{missed === 1 ? " is" : "s are"} past {missed === 1 ? "its" : "their"} deadline
            </p>
          )}
          {late + warn > 0 && (
            <p role="status" className="flex items-center gap-inner">
              <Hourglass className={`size-4 ${late ? "text-status-callout-foreground" : "text-warning-foreground"}`} aria-hidden />
              {ageSummary(late, warn)}
            </p>
          )}
          {toReview > 0 && show !== "ai" && (
            <Button size="sm" variant="ghost" onClick={() => setShow("ai")}>
              <Sparkles /> {toReview} AI task{toReview === 1 ? "" : "s"} to review
            </Button>
          )}
          <Button size="sm" variant={oldestFirst ? "secondary" : "ghost"} aria-pressed={oldestFirst} onClick={() => setOldestFirst((v) => !v)}>
            <ArrowUpNarrowWide /> Oldest first
          </Button>
          <div className="flex items-center gap-inner">
            <Label htmlFor="task-show" className="text-muted-foreground font-normal">Show</Label>
            <NativeSelect id="task-show" value={show} onChange={(e) => setShow(e.target.value as typeof show)} className="w-44">
              <NativeSelectOption value="all">All tasks</NativeSelectOption>
              <NativeSelectOption value="mine">For me</NativeSelectOption>
              {senior && <NativeSelectOption value="assigned">I assigned</NativeSelectOption>}
              <NativeSelectOption value="ai">AI to review</NativeSelectOption>
            </NativeSelect>
          </div>
        </div>
      )}
      <Card className="max-w-row py-0" role="tabpanel" aria-label={TAB_LABEL[tab]}>
        <CardContent className="divide-y px-0">
          {tasks.isPending && <Skeleton className="m-4 h-6" />}
          {tasks.isError && <QueryError message="Couldn't load tasks." onRetry={() => tasks.refetch()} />}
          {sorted?.length === 0 && (
            <EmptyState icon={CheckSquare} title={tab === "open" ? "No open tasks" : `No ${TAB_LABEL[tab].toLowerCase()} tasks`}>
              {tab === "open" ? "Add one below, or approve a task the assistant found in Suggested changes." : tab === "snoozed" ? "Snooze a task to hide it from your list until later. It comes back with a notification." : undefined}
            </EmptyState>
          )}
          {rows.slice(0, reveal.shown).map(({ item: t, leaving }) => (
            <div key={t.id} className={cn(leaving && "collapse-out")} aria-hidden={leaving || undefined} inert={leaving || undefined}>
              <TaskRow t={t} now={now} />
            </div>
          ))}
          <RevealMore reveal={reveal} total={rows.length} noun="tasks" />
          {tab === "open" && <NewTaskForm />}
        </CardContent>
      </Card>
    </div>
  );
}
