/**
 * Weekly chief check-in pack (SEN1, docs/adr/0048): one page per Chief Scribe, on screen and in
 * print. Senior roles pick a chief; a chief sees their own. The summary is worded by AI from the
 * numbers below it, never more.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Check, CheckCircle2, ClipboardList, Heart, Printer, Sparkles } from "lucide-react";
import { formatGoalValue, type CheckInPack } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat } from "@/components/ui/stat";
import { formatDate } from "@/lib/format";
import { GoalsList } from "./goals";
import { leadershipError, useLeadershipActions, usePack, usePackChiefs } from "./api";

const change = (now: number | null, before: number | null, higherIsGood: boolean, fmt: (n: number) => string) => {
  if (now === null || before === null) return undefined;
  const diff = now - before;
  if (Math.abs(diff) < 1e-9) return { value: "same as the week before", direction: "flat" as const };
  return { value: `${fmt(Math.abs(diff))} vs the week before`, direction: diff > 0 ? ("up" as const) : ("down" as const), good: diff > 0 === higherIsGood };
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="break-inside-avoid">
      <CardHeader className="pb-0">
        <CardTitle className="text-sm">
          <h3>{title}</h3>
        </CardTitle>
      </CardHeader>
      <CardContent className="text-sm">{children}</CardContent>
    </Card>
  );
}

function Topics({ pack }: { pack: CheckInPack }) {
  const { addTopic, topicDone } = useLeadershipActions();
  const [text, setText] = useState("");
  return (
    <Section title="Topics to raise">
      {pack.topics.length ? (
        <ul className="divide-y" aria-label="Topics to raise">
          {pack.topics.map((t) => (
            <li key={t.id} className="flex items-start justify-between gap-stack py-1.5">
              <span className="min-w-0">
                {t.text}
                <span className="text-muted-foreground block text-xs">Added by {t.by}</span>
              </span>
              <Button size="sm" variant="ghost" className="print:hidden" onClick={() => topicDone.mutate(t.id)} aria-label={`Mark "${t.text}" done`}>
                <Check /> Done
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">Nothing added yet.</p>
      )}
      <form
        className="mt-2 grid gap-inner print:hidden"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) addTopic.mutate({ chiefUserId: pack.chief.id, text: text.trim() }, { onSuccess: () => setText("") });
        }}
      >
        <NoPatientInfo value={text} />
        <div className="flex items-end gap-inner">
          <div className="min-w-0 flex-1">
            <Field label="Add a topic" error={leadershipError(addTopic.error) ?? undefined}>
              <Input value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder="Something to talk about at the check-in" />
            </Field>
          </div>
          <Button type="submit" variant="outline" disabled={!text.trim()} loading={addTopic.isPending}>
            Add
          </Button>
        </div>
      </form>
    </Section>
  );
}

export function PackView({ pack }: { pack: CheckInPack }) {
  const n = pack.numbers;
  const p = pack.previous;
  const waiting = pack.approvalsWaiting.reduce((s, a) => s + a.count, 0);
  const clear: string[] = [];
  const sections: ReactNode[] = [];
  if (pack.approvalsWaiting.length)
    sections.push(
      <Section key="approvals" title={`Approvals waiting${waiting ? ` (${waiting})` : ""}`}>
        <ul className="divide-y">
          {pack.approvalsWaiting.map((a) => (
            <li key={a.key} className="flex justify-between py-1.5">
              <span>{a.label}</span>
              <span className="tabular-nums">{a.count}</span>
            </li>
          ))}
        </ul>
      </Section>,
    );
  else clear.push("no approvals waiting");
  if (pack.overdueTasks.length)
    sections.push(
      <Section key="overdue" title={`Overdue tasks (${pack.overdueTasks.length})`}>
        <ul className="divide-y">
          {pack.overdueTasks.map((t) => (
            <li key={t.id} className="flex justify-between gap-stack py-1.5">
              <Link to={`/tasks?task=${t.id}`} className="text-link min-w-0 hover:underline">
                {t.title}
              </Link>
              <span className="text-muted-foreground shrink-0 text-xs tabular-nums">Due {formatDate(t.dueDate)}</span>
            </li>
          ))}
        </ul>
      </Section>,
    );
  else clear.push("no overdue tasks");
  if (pack.goals.length)
    sections.push(
      <Section key="goals" title="Division goals">
        <GoalsList goals={pack.goals} />
      </Section>,
    );
  else clear.push("no division goals set (add them on the Goals tab)");
  if (pack.wins.length)
    sections.push(
      <Section key="wins" title="Wins">
        <ul className="divide-y" aria-label="Thank-yous this week">
          {pack.wins.map((w, i) => (
            <li key={i} className="py-1.5">
              <span className="inline-flex items-center gap-1 font-medium">
                <Heart className="text-brand size-3.5" aria-hidden /> {w.scribeName}
              </span>
              <span className="text-muted-foreground block text-xs">
                “{w.message}”, from {w.from}
                {w.peer ? " (a colleague)" : ""}
              </span>
            </li>
          ))}
        </ul>
      </Section>,
    );
  else clear.push("no thank-yous this week");
  return (
    <article className="space-y-group" aria-labelledby="pack-title">
      <header className="flex flex-wrap items-start justify-between gap-stack">
        <div>
          <h2 id="pack-title" className="text-title-section font-semibold">
            {pack.chief.name}: weekly check-in
          </h2>
          <p className="text-muted-foreground text-sm">
            {pack.divisions.map((d) => d.name).join(", ") || "No divisions"} · {formatDate(pack.from)} to {formatDate(pack.to)}
          </p>
        </div>
        <Button variant="outline" className="print:hidden" onClick={() => window.print()}>
          <Printer /> Print
        </Button>
      </header>

      <Card>
        <CardContent className="space-y-1 pt-4">
          <p className="max-w-[75ch] text-sm leading-relaxed">{pack.summary}</p>
          {pack.byAi && (
            <p className="text-muted-foreground inline-flex items-center gap-1 text-xs">
              <Sparkles className="size-3" aria-hidden /> Worded by AI from the numbers below.
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-stack lg:grid-cols-4">
        <Stat label="Fill rate" value={formatGoalValue("fill_rate", n.fillRate)} hint={`${n.assigned} of ${n.total} shifts`} change={change(n.fillRate, p.fillRate, true, (x) => `${Math.round(x * 100)} points`)} />
        <Stat label="Time to fill" value={n.timeToFill === null ? "–" : Math.round(n.timeToFill)} unit={n.timeToFill === null ? undefined : "h"} hint="Median, open to filled" change={change(n.timeToFill, p.timeToFill, false, (x) => `${Math.round(x)} h`)} />
        <Stat label="Call-outs" value={n.callOuts} change={change(n.callOuts, p.callOuts, false, (x) => String(x))} />
        <Stat label="Late corrections" value={pack.lateCorrections} hint="Time card corrections after the cutoff" change={change(n.lateCorrections, p.lateCorrections, false, (x) => String(x))} />
      </div>

      {/* References review D2: only sections with something in them get a card; the rest share one "All clear" line (like Today). */}
      {clear.length > 0 && (
        <p className="text-muted-foreground flex items-start gap-2 text-sm">
          <CheckCircle2 className="text-success mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <span className="text-foreground font-medium">All clear:</span> {clear.join(", ")}.
          </span>
        </p>
      )}
      {sections.length > 0 && <div className="grid items-start gap-group md:grid-cols-2 print:grid-cols-2">{sections}</div>}
      <Topics pack={pack} />
    </article>
  );
}

export function PackTab({ myUserId, isChief }: { myUserId: string; isChief: boolean }) {
  const chiefs = usePackChiefs();
  const [chief, setChief] = useState<string | null>(isChief ? myUserId : null);
  useEffect(() => {
    if (!chief && chiefs.data?.length) setChief(chiefs.data[0]!.userId);
  }, [chief, chiefs.data]);
  const q = usePack(chief);
  if (chiefs.isError) return <QueryError onRetry={() => chiefs.refetch()} />;
  if (chiefs.data && !chiefs.data.length)
    return (
      <EmptyState icon={ClipboardList} title="No chiefs to check in with" size="compact">
        Packs appear for Chief Scribes with divisions. Add them in Settings, Team.
      </EmptyState>
    );
  return (
    <div className="space-y-group">
      {!isChief && (
        <div className="max-w-xs print:hidden">
          <Field label="Chief Scribe">
            <NativeSelect value={chief ?? ""} onChange={(e) => setChief(e.target.value)}>
              {(chiefs.data ?? []).map((c) => (
                <NativeSelectOption key={c.userId} value={c.userId}>
                  {c.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>
      )}
      {q.isError ? <QueryError onRetry={() => q.refetch()} /> : !q.data ? <Skeleton className="h-72" /> : <PackView pack={q.data} />}
      {q.data && !q.data.byAi && (
        <Badge variant="outline" className="print:hidden">
          Plain summary (the AI wasn't available)
        </Badge>
      )}
    </div>
  );
}
