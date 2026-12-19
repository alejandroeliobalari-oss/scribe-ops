/**
 * End-of-day summaries (SEN4, docs/adr/0048). A Chief Scribe edits the draft Roster made from the
 * day's activity and sends it to the Senior Chief; senior roles see every chief's summary for a
 * day on one page, and who hasn't sent one yet.
 */
import { useEffect, useState } from "react";
import { Send } from "lucide-react";
import { CHECK_OUT_ISSUE_LABEL, type CheckOutIssue, type DaySummary } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/format";
import { leadershipError, useDaySummaries, useLeadershipActions, useMyDaySummary } from "./api";

function Facts({ s }: { s: DaySummary }) {
  const f = s.facts;
  const items = [
    `${f.callOuts.length} call-out${f.callOuts.length === 1 ? "" : "s"}`,
    `${f.filled} gap${f.filled === 1 ? "" : "s"} filled`,
    `${f.stillOpen} still open`,
    `${f.checkOutIssues.length} check-out issue${f.checkOutIssues.length === 1 ? "" : "s"}`,
    `${f.concerns.length} client concern${f.concerns.length === 1 ? "" : "s"}`,
  ];
  return (
    <ul className="text-muted-foreground flex flex-wrap gap-x-stack gap-y-1 text-xs" aria-label="From the day's activity">
      {items.map((i) => (
        <li key={i}>{i}</li>
      ))}
    </ul>
  );
}

function MyDay({ date }: { date: string }) {
  const q = useMyDaySummary(date);
  const { saveDay } = useLeadershipActions();
  const toast = useToast();
  const [body, setBody] = useState("");
  useEffect(() => {
    if (q.data) setBody(q.data.body);
  }, [q.data?.id, q.data?.date, q.data?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  if (q.isError) return <QueryError onRetry={() => q.refetch()} />;
  if (!q.data) return <Skeleton className="h-48" />;
  const s = q.data;
  const save = (send: boolean) =>
    saveDay.mutate({ date, body, send }, { onSuccess: () => toast(send ? "Sent to the Senior Chief." : "Saved.", "success") });
  return (
    <Card>
      <CardHeader className="pb-0">
        <CardTitle className="flex flex-wrap items-center gap-stack text-sm">
          <h3>My summary for {formatDate(date)}</h3>
          <Badge variant={s.status === "sent" ? "success" : "outline"}>{s.status === "sent" ? "Sent" : "Draft"}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-stack">
        <Facts s={s} />
        <NoPatientInfo value={body} />
        <Field label="Summary" hint="Roster drafted this from the day's call-outs, open shifts, check-out issues and client concerns. Change anything, then send.">
          <Textarea rows={8} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} />
        </Field>
        {saveDay.error && <p className="text-destructive text-sm">{leadershipError(saveDay.error)}</p>}
        <div className="flex flex-wrap gap-inner">
          <Button onClick={() => save(true)} disabled={!body.trim()} loading={saveDay.isPending && saveDay.variables?.send}>
            <Send /> {s.status === "sent" ? "Send update" : "Send to Senior Chief"}
          </Button>
          {s.status !== "sent" && (
            <Button variant="outline" onClick={() => save(false)} disabled={!body.trim()} loading={saveDay.isPending && !saveDay.variables?.send}>
              Save draft
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function AllChiefs({ date }: { date: string }) {
  const q = useDaySummaries(date);
  if (q.isError) return <QueryError onRetry={() => q.refetch()} />;
  if (!q.data) return <Skeleton className="h-48" />;
  const { sent, waiting } = q.data;
  return (
    <div className="space-y-group">
      {sent.length ? (
        <div className="grid items-start gap-group md:grid-cols-2">
          {sent.map((s) => (
            <Card key={s.id}>
              <CardHeader className="pb-0">
                <CardTitle className="text-sm">
                  <h3>{s.chiefName}</h3>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-stack">
                <p className="text-sm whitespace-pre-line">{s.body}</p>
                {s.facts.checkOutIssues.length > 0 && (
                  <ul className="text-muted-foreground text-xs" aria-label={`Check-out issues in ${s.chiefName}'s divisions`}>
                    {s.facts.checkOutIssues.map((i, n) => (
                      <li key={n}>
                        {i.scribe} with {i.provider}: {i.issues.map((k) => CHECK_OUT_ISSUE_LABEL[k as CheckOutIssue] ?? k).join(", ")}
                      </li>
                    ))}
                  </ul>
                )}
                <Facts s={s} />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState icon={Send} title="No summaries yet" size="compact">
          Chiefs get a draft at the end of office hours and send it from here.
        </EmptyState>
      )}
      {waiting.length > 0 && (
        <p className="text-muted-foreground text-sm">
          Not sent yet: {waiting.map((w) => `${w.name}${w.drafted ? " (draft started)" : ""}`).join(", ")}.
        </p>
      )}
    </div>
  );
}

export function DayTab({ today, isChief, initialDate }: { today: string; isChief: boolean; initialDate?: string | null }) {
  const [date, setDate] = useState(initialDate && initialDate <= today ? initialDate : today);
  return (
    <div className="space-y-group">
      <div className="max-w-xs">
        <Field label="Day">
          <DateField value={date} max={today} onValueChange={(v) => v && setDate(v)} />
        </Field>
      </div>
      {isChief ? <MyDay date={date} /> : <AllChiefs date={date} />}
    </div>
  );
}
