/**
 * Task rules (docs/adr/0037): your own "when this happens, add a task" rules. A rule watches new
 * email in your Gmail (from a scribe, a provider or an address, with words in the subject or body)
 * or a Roster event, and adds a task for you. Nobody else sees your rules.
 */
import { useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, FlaskConical, Pencil, Plus, Sparkles, Trash2, X, Zap } from "lucide-react";
import { Link } from "react-router";
import {
  EMAIL_FROM,
  EMAIL_FROM_LABELS,
  TASK_RULE_OUTCOME_LABELS,
  TASK_RULE_STARTERS,
  TASK_RULE_TRIGGERS,
  TASK_RULE_TRIGGER_LABELS,
  TaskRuleInput as TaskRuleSchema,
  defaultTaskTitle,
  isChatTrigger,
  isMessageTrigger,
  type EmailFrom,
  type TaskRuleInput,
  type TaskRuleTestResult,
  type TaskRuleTrigger,
  type TaskRuleView,
} from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { errorMessage, formatDateTime } from "@/features/directory/shared";
import { patientInfoMessage } from "@/lib/patient-info";
import { useAiWatch, useRuleActivity, useRuleOptions, useTaskRuleMutations, useTaskRules, type RuleOptions } from "@/features/task-rules/api";
import { GmailStatusLine } from "@/features/task-rules/gmail-card";
import { DraftRestore } from "@/components/ui/draft-restore";
import { useFormDraft } from "@/lib/drafts";

interface Draft {
  name: string;
  trigger: TaskRuleTrigger;
  from: EmailFrom;
  scribeIds: string[];
  providerIds: string[];
  siteIds: string[];
  addresses: string;
  subjectWords: string;
  bodyWords: string;
  skipWords: string;
  wordsMatch: "any" | "all";
  oncePerConversation: boolean;
  skipAutomatic: boolean;
  useAi: boolean;
  aiAsk: string;
  assignTo: string;
  title: string;
  details: string;
  due: string;
  notify: boolean;
  enabled: boolean;
}

const words = (s: string) => s.split(",").map((w) => w.trim()).filter(Boolean);

function toDraft(r?: TaskRuleInput): Draft {
  const trigger = r?.trigger ?? "email_received";
  const c = r?.conditions ?? {};
  return {
    name: r?.name ?? "",
    trigger,
    from: c.from ?? "any_scribe",
    scribeIds: c.scribeIds ?? [],
    providerIds: c.providerIds ?? [],
    siteIds: c.siteIds ?? [],
    addresses: (c.addresses ?? []).join(", "),
    subjectWords: (c.subjectWords ?? []).join(", "),
    bodyWords: (c.bodyWords ?? []).join(", "),
    skipWords: (c.skipWords ?? []).join(", "),
    wordsMatch: c.wordsMatch ?? "any",
    oncePerConversation: c.oncePerConversation ?? true,
    skipAutomatic: c.skipAutomatic ?? true,
    useAi: !!c.aiAsk,
    aiAsk: c.aiAsk ?? "",
    assignTo: r?.task.assignTo ?? "",
    title: r?.task.title ?? defaultTaskTitle(trigger),
    details: r?.task.details ?? "",
    due: r?.task.dueInDays === null || r?.task.dueInDays === undefined ? "" : String(r.task.dueInDays),
    notify: r?.task.notify ?? false,
    enabled: r?.enabled ?? true,
  };
}

/** Who a chat rule can be about: chat has no email addresses or providers. */
const CHAT_FROM: EmailFrom[] = ["anyone", "any_scribe", "scribes"];

function toInput(d: Draft): TaskRuleInput {
  const email = isMessageTrigger(d.trigger);
  const chat = isChatTrigger(d.trigger);
  return {
    name: d.name,
    trigger: d.trigger,
    conditions: email
      ? {
          from: d.from,
          scribeIds: d.from === "scribes" ? d.scribeIds : [],
          providerIds: d.from === "providers" ? d.providerIds : [],
          addresses: d.from === "addresses" || d.from === "in_roster" ? words(d.addresses) : [],
          subjectWords: chat ? [] : words(d.subjectWords),
          bodyWords: words(d.bodyWords),
          skipWords: words(d.skipWords),
          wordsMatch: d.wordsMatch,
          oncePerConversation: d.oncePerConversation,
          skipAutomatic: chat ? false : d.skipAutomatic,
          aiAsk: d.useAi ? d.aiAsk.trim() || null : null,
        }
      : { scribeIds: d.scribeIds, providerIds: d.providerIds, siteIds: d.siteIds },
    task: { title: d.title, details: d.details.trim() || null, dueInDays: d.due === "" ? null : Number(d.due), notify: d.notify, assignTo: d.assignTo || null },
    enabled: d.enabled,
  };
}

/** Chips plus a search picker: choose several scribes, providers or sites. */
function MultiPick({ label, hint, all, value, onChange, noun }: { label: string; hint?: string; all: { id: string; name: string }[]; value: string[]; onChange: (v: string[]) => void; noun: string }) {
  const byId = new Map(all.map((o) => [o.id, o.name]));
  return (
    <Field label={label} hint={hint} optional={!hint}>
      {(p) => (
        <div className="grid gap-inner">
          <Combobox
            {...p}
            value=""
            nativeUpTo={0}
            placeholder={`Choose a ${noun}`}
            options={all.filter((o) => !value.includes(o.id)).map((o) => ({ value: o.id, label: o.name }))}
            onValueChange={(v) => v && onChange([...value, v])}
          />
          {value.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={`Chosen ${noun}s`}>
              {value.map((id) => (
                <li key={id}>
                  <Badge variant="secondary" className="gap-1 pr-1">
                    {byId.get(id) ?? id}
                    <button type="button" className="rounded-full p-0.5 hover:bg-black/10" aria-label={`Remove ${byId.get(id) ?? id}`} onClick={() => onChange(value.filter((x) => x !== id))}>
                      <X className="size-3" />
                    </button>
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Field>
  );
}

function TestResults({ r }: { r: TaskRuleTestResult }) {
  return (
    <section aria-label="Test results" className="bg-muted/40 grid gap-2 rounded-control border p-3 text-sm">
      <p className="font-medium">{r.matches.length ? `${r.matches.length} would have become a task${r.matches.length === 1 ? "" : "s"}` : "Nothing matched"}</p>
      {r.matches.length > 0 && (
        <ul className="grid gap-1">
          {r.matches.map((m) => (
            <li key={m.key} className="flex flex-wrap gap-x-2">
              <span>{m.title}</span>
              {m.when && <span className="text-muted-foreground text-xs">{formatDateTime(m.when)}</span>}
            </li>
          ))}
        </ul>
      )}
      {r.note && <p className="text-muted-foreground text-xs">{r.note}</p>}
      <p className="text-muted-foreground text-xs">Testing adds nothing.</p>
    </section>
  );
}

function RuleEditor({ open, onClose, id, initial, options }: { open: boolean; onClose: () => void; id: string | null; initial: Draft; options: RuleOptions | undefined }) {
  const [d, setD] = useState<Draft>(initial);
  const [test, setTest] = useState<TaskRuleTestResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { save, test: runTest } = useTaskRuleMutations();
  const toast = useToast();
  // EVE7: a half-written new rule is kept on this device.
  const draft = useFormDraft<Draft>("task-rule", d, { enabled: open && !id });
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setD((x) => ({ ...x, [k]: v }));
    setTest(null);
  };
  const email = isMessageTrigger(d.trigger);
  const chat = isChatTrigger(d.trigger);
  const check = () => {
    if (email && d.useAi && !d.aiAsk.trim()) {
      setProblem("Say which emails AI should look for, or turn off Let AI decide.");
      return null;
    }
    const parsed = TaskRuleSchema.safeParse(toInput(d));
    if (parsed.success) return toInput(d);
    setProblem(parsed.error.issues[0]?.message ?? "Check the rule.");
    return null;
  };
  const failed = (e: unknown) => setProblem(patientInfoMessage(e) ?? errorMessage(e));

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} fullScreenOnPhone aria-labelledby="rule-editor-title" className="sm:max-w-xl">
      <form
        className="contents"
        onSubmit={(e) => {
          e.preventDefault();
          setProblem(null);
          const input = check();
          if (!input) return;
          save.mutate(
            { id, input },
            {
              onSuccess: () => {
                toast(id ? "Rule saved." : "Rule added. It acts on new email and events from now on.");
                if (!id) draft.clear();
                onClose();
              },
              onError: failed,
            },
          );
        }}
      >
        <DialogHeader>
          <DialogTitle id="rule-editor-title">{id ? "Edit rule" : "New rule"}</DialogTitle>
          <DialogDescription>When this happens, Roster adds a task for you.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!id && draft.saved && <DraftRestore what="rule" onRestore={() => setD(draft.restore())} onDiscard={draft.discard} />}
          <Field label="Name">
            <Input value={d.name} maxLength={80} placeholder="Scribe out sick" onChange={(e) => set("name", e.target.value)} />
          </Field>
          <Field label="When">
            <NativeSelect
              className="w-full"
              value={d.trigger}
              onChange={(e) => {
                const t = e.target.value as TaskRuleTrigger;
                setD((x) => ({ ...x, trigger: t, from: isChatTrigger(t) && !CHAT_FROM.includes(x.from) ? "anyone" : x.from, title: x.title === defaultTaskTitle(x.trigger) ? defaultTaskTitle(t) : x.title, scribeIds: [], providerIds: [], siteIds: [] }));
                setTest(null);
              }}
            >
              {TASK_RULE_TRIGGERS.map((t) => (
                <NativeSelectOption key={t} value={t}>
                  {TASK_RULE_TRIGGER_LABELS[t]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>

          {email ? (
            <fieldset className="grid gap-4">
              <legend className="text-title-card mb-2 font-semibold">{chat ? "Which messages" : "Which emails"}</legend>
              {chat && <p className="text-muted-foreground text-sm">Direct messages to you, and chat messages that @mention you.</p>}
              <Field label="From">
                <NativeSelect className="w-full" value={d.from} onChange={(e) => set("from", e.target.value as EmailFrom)}>
                  {(chat ? CHAT_FROM : EMAIL_FROM).map((f) => (
                    <NativeSelectOption key={f} value={f}>
                      {EMAIL_FROM_LABELS[f]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              {d.from === "scribes" && <MultiPick label="Scribes" hint="Matches their work and personal email." noun="scribe" all={options?.scribes ?? []} value={d.scribeIds} onChange={(v) => set("scribeIds", v)} />}
              {d.from === "providers" && <MultiPick label="Providers" hint="Matches the email on their profile." noun="provider" all={options?.providers ?? []} value={d.providerIds} onChange={(v) => set("providerIds", v)} />}
              {d.from === "in_roster" && (
                <Field label="Leadership outside Roster" optional hint="Managers on the Roster team already count as leadership. Add other addresses, or @domain for everyone there.">
                  <Input value={d.addresses} placeholder="director@company.com, @company.com" onChange={(e) => set("addresses", e.target.value)} />
                </Field>
              )}
              {d.from === "addresses" && (
                <Field label="Email addresses" hint="Separate with commas. Use @clinic.org for anyone at that domain.">
                  <Input value={d.addresses} placeholder="frontdesk@clinic.org, @hospital.org" onChange={(e) => set("addresses", e.target.value)} />
                </Field>
              )}
              {!chat && (
                <Field label="Subject has" optional hint="Words or phrases, separated with commas. Capitals don't matter.">
                  <Input value={d.subjectWords} placeholder="sick, call out, running late" onChange={(e) => set("subjectWords", e.target.value)} />
                </Field>
              )}
              <Field label={chat ? "Message has" : "Body has"} optional hint={chat ? "Words or phrases, separated with commas. Capitals don't matter." : "Roster reads the body only to check these words, and never keeps it."}>
                <Input value={d.bodyWords} placeholder="clinic closed, vacation" onChange={(e) => set("bodyWords", e.target.value)} />
              </Field>
              {(words(d.subjectWords).length + words(d.bodyWords).length > 1) && (
                <Field label="Match">
                  <NativeSelect className="w-full" value={d.wordsMatch} onChange={(e) => set("wordsMatch", e.target.value as "any" | "all")}>
                    <NativeSelectOption value="any">Any of the words</NativeSelectOption>
                    <NativeSelectOption value="all">All of the words</NativeSelectOption>
                  </NativeSelect>
                </Field>
              )}
              <div className="grid gap-inner rounded-control border p-3">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <Checkbox checked={d.useAi} onChange={(e) => set("useAi", e.target.checked)} />
                  <Sparkles className="size-4" aria-hidden /> Let AI decide
                </label>
                {d.useAi && (
                  <Field label={chat ? "Which messages, in your words" : "Which emails, in your words"} hint={`After the checks above, AI reads the ${chat ? "message" : "email"}, decides if it fits, and writes the task's title, details and due date. Patient details are hidden from it, and the ${chat ? "message" : "email"} isn't kept.`}>
                    <Input value={d.aiAsk} maxLength={300} placeholder="A scribe says they can't make a shift" onChange={(e) => set("aiAsk", e.target.value)} />
                  </Field>
                )}
              </div>
              <Field label="Skip if it has" optional hint="If the subject or body has any of these, no task. For example: feeling better, never mind.">
                <Input value={d.skipWords} placeholder="feeling better, never mind" onChange={(e) => set("skipWords", e.target.value)} />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={d.oncePerConversation} onChange={(e) => set("oncePerConversation", e.target.checked)} />
                {chat ? "One task per conversation (more messages soon after add nothing)" : "One task per conversation (replies in the same thread add nothing)"}
              </label>
              {!chat && (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={d.skipAutomatic} onChange={(e) => set("skipAutomatic", e.target.checked)} />
                  Skip automatic emails (out-of-office replies and mailing lists)
                </label>
              )}
            </fieldset>
          ) : (
            <fieldset className="grid gap-4">
              <legend className="text-title-card mb-2 font-semibold">Only for</legend>
              <MultiPick label="Scribes" noun="scribe" all={options?.scribes ?? []} value={d.scribeIds} onChange={(v) => set("scribeIds", v)} />
              <MultiPick label="Providers" noun="provider" all={options?.providers ?? []} value={d.providerIds} onChange={(v) => set("providerIds", v)} />
              <MultiPick label="Sites" noun="site" all={options?.sites ?? []} value={d.siteIds} onChange={(v) => set("siteIds", v)} />
            </fieldset>
          )}

          <fieldset className="grid gap-4">
            <legend className="text-title-card mb-2 font-semibold">The task</legend>
            <NoPatientInfo value={`${d.title} ${d.details}`} />
            <Field label="Title" hint={email && d.useAi ? "Used when AI can't write one. {sender} is who sent it." : email ? "{sender} is who sent it and {subject} its subject line. A subject with patient information is left out." : "{event} says what happened and {scribe} names the scribe."}>
              <Input value={d.title} maxLength={140} onChange={(e) => set("title", e.target.value)} />
            </Field>
            <Field label="Details" optional>
              <Input value={d.details} maxLength={500} placeholder="Call the scribe, then find cover." onChange={(e) => set("details", e.target.value)} />
            </Field>
            <Field label="Due">
              <NativeSelect className="w-full" value={d.due} onChange={(e) => set("due", e.target.value)}>
                <NativeSelectOption value="">No due date</NativeSelectOption>
                <NativeSelectOption value="0">The same day</NativeSelectOption>
                <NativeSelectOption value="1">The next day</NativeSelectOption>
                <NativeSelectOption value="2">In 2 days</NativeSelectOption>
                <NativeSelectOption value="3">In 3 days</NativeSelectOption>
                <NativeSelectOption value="7">In a week</NativeSelectOption>
              </NativeSelect>
            </Field>
            {!!options?.assignees.length && (
              <Field label="For" hint="Give the task to a chief. They get a notification, as when you assign a task.">
                <NativeSelect className="w-full" value={d.assignTo} onChange={(e) => set("assignTo", e.target.value)}>
                  <NativeSelectOption value="">Me</NativeSelectOption>
                  {options.assignees.map((a) => (
                    <NativeSelectOption key={a.id} value={a.id}>
                      {a.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
            )}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={d.notify} onChange={(e) => set("notify", e.target.checked)} />
              Also notify me
            </label>
          </fieldset>

          {test && <TestResults r={test} />}
          {problem && (
            <p role="alert" className="text-destructive text-sm">
              {problem}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            className="sm:mr-auto"
            loading={runTest.isPending}
            onClick={() => {
              setProblem(null);
              const input = check();
              if (input) runTest.mutate(input, { onSuccess: setTest, onError: failed });
            }}
          >
            <FlaskConical /> Test rule
          </Button>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            Save
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** What a rule did lately: tasks it added, and what it skipped and why. */
function RuleActivity({ id }: { id: string }) {
  const act = useRuleActivity(id, true);
  if (act.isPending) return <Skeleton className="h-5" />;
  if (act.isError) return <p className="text-destructive text-xs">Couldn't load what this rule did.</p>;
  if (!act.data.length) return <p className="text-muted-foreground text-xs">Nothing yet. Emails that don't match aren't listed.</p>;
  return (
    <ul className="grid gap-1 text-xs" aria-label="Recent activity">
      {act.data.map((a, i) => (
        <li key={i} className="flex flex-wrap gap-x-2">
          <span className="text-muted-foreground tabular-nums">{formatDateTime(a.at)}</span>
          <span>{TASK_RULE_OUTCOME_LABELS[a.outcome]}</span>
          {a.taskId && a.taskTitle && (
            <Link className="text-primary underline underline-offset-4" to={`/tasks?task=${a.taskId}`}>
              {a.taskTitle}
            </Link>
          )}
          {a.taskStatus && a.taskStatus !== "open" && <span className="text-muted-foreground">({a.taskStatus})</span>}
        </li>
      ))}
    </ul>
  );
}

function RuleRow({ r, onEdit, onMove, first, last }: { r: TaskRuleView; onEdit: () => void; onMove: (by: -1 | 1) => void; first: boolean; last: boolean }) {
  const { toggle, remove, reorder } = useTaskRuleMutations();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  return (
    <li className="grid gap-inner px-4 py-row">
      <div className="flex flex-wrap items-center gap-stack">
        <Switch checked={r.enabled} onCheckedChange={(enabled) => toggle.mutate({ id: r.id, enabled })} aria-label={`${r.enabled ? "Turn off" : "Turn on"} ${r.name}`} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{r.name}</p>
          <p className="text-sm">{r.sentence}</p>
          <button type="button" className="text-muted-foreground inline-flex items-center gap-1 text-xs hover:underline" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {r.fired ? `Added ${r.fired} task${r.fired === 1 ? "" : "s"}, last ${formatDateTime(r.lastFiredAt!)}` : "No tasks yet"}
            <ChevronDown className={`size-3 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
            <span className="sr-only">Show recent activity for {r.name}</span>
          </button>
        </div>
        <div className="flex items-center">
          <Button size="icon-sm" variant="ghost" aria-label={`Move ${r.name} up`} disabled={first || reorder.isPending} onClick={() => onMove(-1)}>
            <ArrowUp />
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={`Move ${r.name} down`} disabled={last || reorder.isPending} onClick={() => onMove(1)}>
            <ArrowDown />
          </Button>
          <Button size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit ${r.name}`}>
            <Pencil /> Edit
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Delete ${r.name}`}
            onClick={async () =>
              (await confirm({ title: `Delete “${r.name}”?`, description: "Tasks it already added stay. This can't be undone.", confirmLabel: "Delete rule", destructive: true })) && remove.mutate(r.id)
            }
          >
            <Trash2 />
          </Button>
        </div>
      </div>
      {open && (
        <div className="pl-12">
          <RuleActivity id={r.id} />
        </div>
      )}
    </li>
  );
}

/** One switch for AI watching email and chat, with a box for each. */
function AiWatchCard() {
  const watch = useAiWatch();
  const { aiWatch } = useTaskRuleMutations();
  const toast = useToast();
  const [leaders, setLeaders] = useState<string | null>(null);
  const fail = (e: unknown) => toast(patientInfoMessage(e) ?? errorMessage(e), { tone: "error" });
  // Set at once on a tap, so the box doesn't flick back while the save runs.
  const [want, setWant] = useState<{ email?: boolean; chat?: boolean }>({});
  const v = aiWatch.isPending ? aiWatch.variables : undefined;
  const email = want.email ?? v?.email ?? v?.enabled ?? !!watch.data?.email;
  const chat = want.chat ?? v?.chat ?? v?.enabled ?? !!watch.data?.chat;
  const setBox = (box: { email: boolean } | { chat: boolean }) => {
    setWant(box);
    aiWatch.mutate(box, { onError: fail, onSettled: () => void watch.refetch().finally(() => setWant({})) });
  };
  const on = email || chat;
  const shown = leaders ?? (watch.data?.leaders ?? []).join(", ");
  const perDay = watch.data?.perDay ?? 100;
  return (
    <Card>
      <CardContent className="grid gap-stack">
        <div className="flex items-start gap-stack">
          <Sparkles className="text-primary mt-0.5 size-5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p id="ai-watch-label" className="text-sm font-medium">
              AI watches my inbox and chat
            </p>
            <p className="text-muted-foreground text-sm">
              AI reads new email from scribes, providers and leadership, plus chat messages sent to you or that @mention you. Anything that needs you becomes a task marked AI, for you to keep or dismiss. Email from leadership always becomes a task, and general announcements become FYI tasks with no due date. Your own rules go first. Patient details are hidden from AI, and messages aren't kept. Up to {perDay} emails and {perDay} chats a day for the whole team.
            </p>
          </div>
          <Switch
            aria-labelledby="ai-watch-label"
            checked={on}
            disabled={watch.isPending}
            onCheckedChange={(enabled) =>
              aiWatch.mutate(
                { enabled },
                { onSuccess: () => toast(enabled ? "AI is watching your inbox and chat. It looks at new messages from now on." : "AI stopped watching your inbox and chat."), onError: fail },
              )
            }
          />
        </div>
        {on && (
          <div className="flex flex-wrap gap-x-6 gap-y-2 pl-8" role="group" aria-label="What AI reads">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={email} disabled={aiWatch.isPending} onChange={(e) => setBox({ email: e.target.checked })} />
              Email
            </label>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={chat} disabled={aiWatch.isPending} onChange={(e) => setBox({ chat: e.target.checked })} />
              Chat: direct messages to me and @mentions of me
            </label>
          </div>
        )}
        {on && email && (
          <form
            className="flex flex-wrap items-end gap-stack pl-8"
            onSubmit={(e) => {
              e.preventDefault();
              aiWatch.mutate({ leaders: words(shown) }, { onSuccess: () => (setLeaders(null), toast("Leadership saved.")), onError: fail });
            }}
          >
            <Field label="Leadership outside Roster" optional hint="Managers on the Roster team already count. Add other addresses, or @domain for everyone there." className="min-w-0 flex-1">
              <Input value={shown} placeholder="director@company.com, @company.com" onChange={(e) => setLeaders(e.target.value)} />
            </Field>
            <Button type="submit" variant="outline" disabled={leaders === null} loading={aiWatch.isPending && !!aiWatch.variables?.leaders}>
              Save
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export function TaskRulesPage() {
  const rules = useTaskRules();
  const options = useRuleOptions();
  const { reorder } = useTaskRuleMutations();
  const move = (i: number, by: -1 | 1) => {
    const ids = (rules.data ?? []).map((r) => r.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    reorder.mutate(ids);
  };
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft; n: number } | null>(null);
  const edit = (id: string | null, r?: TaskRuleInput) => setEditing((e) => ({ id, draft: toDraft(r), n: (e?.n ?? 0) + 1 }));

  return (
    <div className="max-w-row space-y-4">
      <PageHeader
        title="Task rules"
        description="Add tasks for yourself when an email, a chat message to you or an event comes in."
        actions={
          <Button onClick={() => edit(null)}>
            <Plus /> New rule
          </Button>
        }
      />
      <GmailStatusLine />
      <AiWatchCard />
      <Card className="py-0">
        <CardContent className="px-0">
          {rules.isPending && <Skeleton className="m-4 h-6" />}
          {rules.isError && <QueryError message="Couldn't load your rules." onRetry={() => rules.refetch()} />}
          {rules.data?.length === 0 && (
            <EmptyState icon={Zap} title="No rules yet">
              Start from an example below, or make a new rule.
            </EmptyState>
          )}
          {!!rules.data?.length && (
            <>
              <ul className="divide-y" aria-label="Your rules">
                {rules.data.map((r, i) => (
                  <RuleRow key={r.id} r={r} onEdit={() => edit(r.id, r)} onMove={(by) => move(i, by)} first={i === 0} last={i === rules.data.length - 1} />
                ))}
              </ul>
              {rules.data.length > 1 && <div className="text-muted-foreground border-t px-4 py-row text-xs">Rules run top to bottom. When one email matches several, only the first adds a task.</div>}
            </>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Start from an example</CardTitle>
          <CardDescription>Opens the rule so you can change it before you save.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-stack sm:grid-cols-2" aria-label="Examples">
            {TASK_RULE_STARTERS.map((s) => (
              <li key={s.id} className="flex items-center gap-stack rounded-control border px-3 py-row">
                <p className="min-w-0 flex-1 text-sm font-medium">{s.title}</p>
                <Button size="sm" variant="outline" aria-label={`Use example: ${s.title}`} onClick={() => edit(null, s.input)}>
                  Use
                </Button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      {editing && <RuleEditor key={editing.n} open id={editing.id} initial={editing.draft} options={options.data} onClose={() => setEditing(null)} />}
    </div>
  );
}
