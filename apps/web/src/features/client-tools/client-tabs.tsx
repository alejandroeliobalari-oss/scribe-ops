/**
 * The client page's client-tools tabs (ideas round three, workstream 5, docs/adr/0046):
 * Requests (asks for coverage from client logins, CLI3), Client voice (quarterly satisfaction,
 * CLI6) and Monthly email (CLI2: review, edit and send; or send without review).
 */
import { useState } from "react";
import { Link } from "react-router";
import { Mail, MessageCircleHeart, Send, Sparkles, UserPlus } from "lucide-react";
import { COVERAGE_ASK_STATUSES, COVERAGE_ASK_STATUS_LABELS, monthLabel, type CoverageAskStatus, type CoverageAskView, type MonthlyEmailView } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat } from "@/components/ui/stat";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { patch, post } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { errText, put, useAct } from "@/features/client-reports/api";
import { csKeys } from "@/features/client-success/api";
import { recentMonths } from "@/features/client-portal/dashboard";
import { todayLocal } from "@/features/directory/shared";
import { CT, asksKey, emailKey, useClientAsks, useClientEmail, useClientVoice, voiceKey } from "./api";

const ASK_BADGE: Record<CoverageAskStatus, Status> = { received: "requested", in_progress: "open", done: "done", declined: "cancelled" };

// ---------------------------------------------------------------------------
// CLI3 Requests from the client

export function ClientAsksTab({ clientId, clientName }: { clientId: string; clientName: string }) {
  const q = useClientAsks(clientId);
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError) return <QueryError message={errText(q.error)} onRetry={() => q.refetch()} />;
  return (
    <>
      <p className="text-muted-foreground text-sm">
        What {clientName}'s logins asked for from their portal. Each one made a task for the account manager; a new provider also joined New providers. They see the status and your note.
      </p>
      {q.data.length === 0 ? (
        <EmptyState icon={UserPlus} title="No requests from this client">
          When someone at {clientName} asks for a new provider or an extra clinic day, it shows here.
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {q.data.map((a) => (
            <li key={a.id}>
              <AskCard a={a} clientId={clientId} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function AskCard({ a, clientId }: { a: CoverageAskView; clientId: string }) {
  const toast = useToast();
  const [status, setStatus] = useState<CoverageAskStatus>(a.status);
  const [note, setNote] = useState(a.statusNote ?? "");
  const save = useAct(() => patch(`${CT}/clients/${clientId}/asks/${a.id}`, { status, statusNote: note || null }), [[...asksKey(clientId)]]);
  const changed = status !== a.status || note !== (a.statusNote ?? "");
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-inner">
          <CardTitle className="text-sm">
            <h3>
              {a.kind === "new_provider" ? "New provider" : "Extra clinic day"}: {a.what}
            </h3>
          </CardTitle>
          <StatusBadge status={ASK_BADGE[a.status]}>{COVERAGE_ASK_STATUS_LABELS[a.status]}</StatusBadge>
        </div>
        <CardDescription>
          From {formatDate(a.fromDate)}
          {a.toDate && a.toDate !== a.fromDate ? ` to ${formatDate(a.toDate)}` : ""}
          {a.site ? ` at ${a.site}` : ""} · asked {formatDate(a.askedOn)}
          {a.askedBy ? ` by ${a.askedBy}` : ""}
          {a.pipelineStage ? ` · New providers: ${a.pipelineStage}` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {a.notes && <p className="bg-muted rounded-control p-2">{a.notes}</p>}
        <form
          className="grid gap-stack sm:grid-cols-[12rem_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(undefined, { onSuccess: () => toast("Saved. The client sees it now."), onError: (err) => toast(errText(err)) });
          }}
        >
          <Field label="Status" hint={a.pipelineStage ? "Follows New providers until you pick one." : undefined}>
            <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as CoverageAskStatus)} className="w-full">
              {COVERAGE_ASK_STATUSES.map((s) => (
                <NativeSelectOption key={s} value={s}>
                  {COVERAGE_ASK_STATUS_LABELS[s]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <div className="space-y-2">
            <NoPatientInfo value={note} />
            <Field label="Note the client sees" optional>
              <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
            </Field>
          </div>
          <Button type="submit" variant="outline" loading={save.isPending} disabled={!changed}>
            Save
          </Button>
        </form>
        {a.taskId && (
          <Link to="/tasks" className="text-link text-xs font-medium">
            Open tasks
          </Link>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// CLI6 Client voice

export function ClientVoiceTab({ clientId, clientName }: { clientId: string; clientName: string }) {
  const q = useClientVoice(clientId);
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError) return <QueryError message={errText(q.error)} onRetry={() => q.refetch()} />;
  const s = q.data;
  return (
    <>
      <p className="text-muted-foreground text-sm">
        Once a quarter, {clientName}'s logins are asked “How happy are you with your scribe support?” (1 to 5) when they sign in. The last six months' average counts towards client health.
      </p>
      <div className="grid grid-cols-2 gap-stack sm:grid-cols-4">
        <Stat label="Average, last 6 months" value={s.average ?? "–"} unit={s.average === null ? undefined : "of 5"} />
        <Stat label="Answers, last 6 months" value={s.answers} />
      </div>
      {s.byQuarter.length === 0 ? (
        <EmptyState icon={MessageCircleHeart} title="No answers yet">
          The question appears a week after a login first signs in, then once each quarter.
        </EmptyState>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                <h2>By quarter</h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="divide-y text-sm">
                {s.byQuarter.map((b) => (
                  <li key={b.quarter} className="flex items-center justify-between gap-stack py-2">
                    <span>{b.quarter.replace("-", " ")}</span>
                    <span className="tabular-nums">
                      {b.average === null ? "No score" : `${b.average} of 5`} · {b.answers} {b.answers === 1 ? "answer" : "answers"}
                      {b.skipped ? `, ${b.skipped} not now` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          {s.recent.length > 0 && (
            <section aria-labelledby="voice-recent" className="space-y-2">
              <h2 id="voice-recent" className="font-semibold">
                Recent answers
              </h2>
              {s.recent.map((r, i) => (
                <Card key={i}>
                  <CardContent className="space-y-1 pt-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-inner">
                      <span className="font-semibold tabular-nums">{r.score} of 5</span>
                      <span className="text-muted-foreground text-xs">
                        {r.by ?? "A client login"} · {formatDate(r.on)}
                      </span>
                    </div>
                    {r.comment && <p>{r.comment}</p>}
                  </CardContent>
                </Card>
              ))}
            </section>
          )}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// CLI2 Monthly email

export function ClientEmailTab({ clientId, clientName }: { clientId: string; clientName: string }) {
  const q = useClientEmail(clientId);
  const toast = useToast();
  const confirm = useConfirm();
  const canEdit = useCan("edit_directory");
  const keys = [[...emailKey(clientId)], [...voiceKey(clientId)], ...csKeys(clientId)];
  const months = recentMonths(todayLocal(), 12).slice(1);
  const [month, setMonth] = useState(months[0]!);
  const draft = useAct(() => post(`${CT}/clients/${clientId}/email/draft`, { month }), keys);
  const auto = useAct((on: boolean) => put(`${CT}/clients/${clientId}/email/settings`, { autoSend: on }), keys);
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError) return <QueryError message={errText(q.error)} onRetry={() => q.refetch()} />;
  const d = q.data;
  const getting = d.recipients.filter((r) => r.on);
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            <h2 className="flex items-center gap-inner">
              <Mail className="size-4" aria-hidden /> Monthly email to {clientName}
            </h2>
          </CardTitle>
          <CardDescription>
            On the 2nd of each month Roster drafts last month's summary: the numbers are computed, the assistant only words the highlights. Read it, change anything, and send it to their logins.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div>
            <p className="font-medium">Goes to</p>
            {d.recipients.length === 0 ? (
              <p className="text-muted-foreground">Nobody yet: add a client login on the Clients page (Setup).</p>
            ) : (
              <ul className="mt-1 flex flex-wrap gap-inner">
                {d.recipients.map((r) => (
                  <li key={r.email}>
                    <Badge variant={r.on ? "secondary" : "outline"}>
                      {r.name}
                      {r.on ? "" : " (turned it off)"}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex items-start justify-between gap-stack rounded-card border p-3">
            <span>
              <span id="auto-send-label" className="font-medium">
                Send without review
              </span>
              <span className="text-muted-foreground block">Off: you get a notification to review each month's draft. On: it goes out on the 2nd by itself.</span>
            </span>
            <Switch
              checked={d.autoSend}
              disabled={!canEdit || auto.isPending}
              onCheckedChange={(v) => auto.mutate(v, { onSuccess: () => toast(v ? "Monthly emails will send by themselves." : "You'll review each monthly email first."), onError: (e) => toast(errText(e)) })}
              aria-labelledby="auto-send-label"
            />
          </div>
          <form
            className="flex flex-wrap items-end gap-stack"
            onSubmit={(e) => {
              e.preventDefault();
              draft.mutate(undefined, { onSuccess: () => toast("Draft ready below."), onError: (err) => toast(errText(err)) });
            }}
          >
            <Field label="Draft a month now">
              <NativeSelect value={month} onChange={(e) => setMonth(e.target.value)}>
                {months.map((m) => (
                  <NativeSelectOption key={m} value={m}>
                    {monthLabel(m)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Button type="submit" variant="outline" loading={draft.isPending}>
              <Sparkles /> Make draft
            </Button>
          </form>
        </CardContent>
      </Card>
      {d.emails.length === 0 ? (
        <EmptyState icon={Mail} title="No monthly emails yet">
          The first draft arrives on the 2nd, or make one now above.
        </EmptyState>
      ) : (
        d.emails.map((e) => <EmailCard key={e.id} e={e} clientId={clientId} keys={keys} recipients={getting.length} confirm={confirm} />)
      )}
    </>
  );
}

function EmailCard({ e, clientId, keys, recipients, confirm }: { e: MonthlyEmailView; clientId: string; keys: unknown[][]; recipients: number; confirm: ReturnType<typeof useConfirm> }) {
  const toast = useToast();
  const [subject, setSubject] = useState(e.subject);
  const [body, setBody] = useState(e.body);
  const changed = subject !== e.subject || body !== e.body;
  const save = useAct(() => patch(`${CT}/clients/${clientId}/email/${e.id}`, { subject, body }), keys);
  const send = useAct(async () => {
    if (changed) await patch(`${CT}/clients/${clientId}/email/${e.id}`, { subject, body });
    return post<{ sent: number; queued: number }>(`${CT}/clients/${clientId}/email/${e.id}/send`);
  }, keys);
  if (e.status === "sent")
    return (
      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-start justify-between gap-inner">
            <CardTitle className="text-sm">
              <h3>{e.monthLabel}</h3>
            </CardTitle>
            <StatusBadge status="done">Sent</StatusBadge>
          </div>
          <CardDescription>
            {e.sentAt ? formatDate(e.sentAt.slice(0, 10)) : ""} · to {e.sentTo} {e.sentTo === 1 ? "person" : "people"}
            {e.sentBy ? ` · ${e.sentBy}` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">{e.subject}</summary>
            <pre className="mt-2 font-sans whitespace-pre-wrap">{e.body}</pre>
          </details>
        </CardContent>
      </Card>
    );
  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-inner">
          <CardTitle className="text-sm">
            <h3>{e.monthLabel}</h3>
          </CardTitle>
          <StatusBadge status="draft">Draft</StatusBadge>
        </div>
        <CardDescription>{e.byAi ? "Highlights worded by the assistant from Roster's numbers. Check them before sending." : "Highlights written from Roster's numbers."}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            void (async () => {
              if (!(await confirm({ title: `Send ${e.monthLabel}'s email?`, description: `It goes to ${recipients} ${recipients === 1 ? "person" : "people"} at the client.`, confirmLabel: "Send" }))) return;
              send.mutate(undefined, {
                onSuccess: (r) => toast(r.queued ? `Ready in the email outbox for ${r.queued}: Gmail isn't connected.` : `Sent to ${r.sent}.`),
                onError: (err) => toast(errText(err)),
              });
            })();
          }}
        >
          <Field label="Subject">
            <Input value={subject} onChange={(ev) => setSubject(ev.target.value)} maxLength={200} />
          </Field>
          <NoPatientInfo value={body} />
          <Field label="Email">
            <Textarea value={body} onChange={(ev) => setBody(ev.target.value)} rows={14} maxLength={8000} />
          </Field>
          <div className="flex flex-wrap gap-stack">
            <Button type="submit" loading={send.isPending} disabled={!recipients}>
              <Send /> Send to {recipients} {recipients === 1 ? "person" : "people"}
            </Button>
            <Button type="button" variant="outline" disabled={!changed} loading={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => toast("Draft saved."), onError: (err) => toast(errText(err)) })}>
              Save draft
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
