/**
 * Requests (docs/adr/0051): extra coverage, "I'm off", schedule or scribe changes, training help.
 * Each one goes to the provider's Chief Scribe as a Task; the list shows what happened and our reply.
 * Concerns and compliments sent from Feedback show in the same list.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Inbox, Plus } from "lucide-react";
import {
  DATED_REQUEST_KINDS,
  PROVIDER_REQUEST_KINDS,
  PROVIDER_REQUEST_KIND_LABELS,
  PROVIDER_REQUEST_STATUS_LABELS,
  providerItemLabel,
  type ProviderRequestKind,
  type ProviderRequestStatus,
  type ProviderRequestView,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { post } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { formatDate, formatRelative } from "@/lib/format";
import { todayLocal } from "@/features/directory/shared";
import { errText } from "@/features/client-reports/api";
import { PP, PROVIDER_MINE_KEY, useMyRequests } from "./api";

export const REQUEST_BADGE: Record<ProviderRequestStatus, Status> = { received: "requested", in_progress: "open", done: "done", declined: "cancelled" };

const HINTS: Record<ProviderRequestKind, string> = {
  extra_coverage: "A scribe for an extra clinic day or added hours.",
  off: "You're out or the clinic is closed. We'll take care of the scribe's shift.",
  schedule_change: "New clinic days or hours from a date on.",
  scribe_change: "Tell us what isn't working. We'll find the right fit.",
  training: "Your template, macros or how you like notes written.",
  other: "Anything else about your scribe support.",
};

export function useRefreshProviderMine() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: PROVIDER_MINE_KEY });
}

export function RequestsView() {
  const q = useMyRequests();
  const [adding, setAdding] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-stack">
        <div>
          <h1 className="text-lg font-semibold">Requests</h1>
          <p className="text-muted-foreground text-sm">Your Chief Scribe gets each request straight away and answers here, usually within two business days.</p>
        </div>
        {!adding && (
          <Button onClick={() => setAdding(true)}>
            <Plus /> New request
          </Button>
        )}
      </div>
      {adding && <RequestForm onDone={() => setAdding(false)} />}
      {q.isPending ? (
        <Skeleton className="h-24" />
      ) : q.isError ? (
        <QueryError className="rounded-card border" message="Couldn't load your requests." onRetry={() => q.refetch()} />
      ) : q.data.length === 0 ? (
        !adding && (
          <EmptyState icon={Inbox} title="No requests yet">
            Ask for extra coverage, tell us you're off, or ask for a change.
          </EmptyState>
        )
      ) : (
        <ul className="space-y-2" aria-label="Your requests">
          {q.data.map((r) => (
            <RequestCard key={r.id} r={r} />
          ))}
        </ul>
      )}
    </div>
  );
}

export function RequestCard({ r, showProvider }: { r: ProviderRequestView; showProvider?: boolean }) {
  const me = useMe();
  const many = showProvider ?? (me.providers?.length ?? 0) > 1;
  return (
    <li>
      <Card>
        <CardContent className="space-y-1 pt-4 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-inner">
            <span className="font-medium">
              {providerItemLabel(r.kind)}
              {many ? ` · ${r.providerName}` : ""}
              {r.scribeName ? ` · ${r.scribeName}` : ""}
            </span>
            {r.kind === "compliment" ? <StatusBadge status="done">Sent to the scribe</StatusBadge> : <StatusBadge status={REQUEST_BADGE[r.status]}>{PROVIDER_REQUEST_STATUS_LABELS[r.status]}</StatusBadge>}
          </div>
          <p className="text-muted-foreground">
            {r.fromDate ? `${formatDate(r.fromDate)}${r.toDate && r.toDate !== r.fromDate ? ` to ${formatDate(r.toDate)}` : ""} · ` : ""}
            sent {formatRelative(r.createdAt)} by {r.createdByName}
          </p>
          {r.details && <p className="whitespace-pre-line">{r.details}</p>}
          {r.reply && (
            <p className="bg-muted rounded-control p-2">
              <span className="font-medium">Our reply: </span>
              {r.reply}
            </p>
          )}
        </CardContent>
      </Card>
    </li>
  );
}

function RequestForm({ onDone }: { onDone: () => void }) {
  const me = useMe();
  const toast = useToast();
  const refresh = useRefreshProviderMine();
  const providers = me.providers ?? [];
  const [providerId, setProviderId] = useState(providers.length === 1 ? providers[0]!.id : "");
  const [kind, setKind] = useState<ProviderRequestKind>("extra_coverage");
  const [fromDate, setFromDate] = useState(todayLocal());
  const [toDate, setToDate] = useState("");
  const [details, setDetails] = useState("");
  const [saving, setSaving] = useState(false);
  const dated = DATED_REQUEST_KINDS.includes(kind);
  const ready = !!providerId && (dated ? !!fromDate : !!details.trim());
  const submit = async () => {
    setSaving(true);
    try {
      await post(`${PP}/mine/requests`, { providerId, kind, fromDate: dated ? fromDate : null, toDate: dated && toDate ? toDate : null, details: details.trim() || null });
      await refresh();
      toast("Sent. Your Chief Scribe has it.");
      onDone();
    } catch (e) {
      toast(errText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card>
      <CardContent className="pt-4">
        <form
          className="grid gap-stack sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {providers.length > 1 && (
            <Field label="Provider" className="sm:col-span-2">
              <NativeSelect value={providerId} onChange={(e) => setProviderId(e.target.value)} className="w-full">
                <NativeSelectOption value="">Pick a provider</NativeSelectOption>
                {providers.map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label="What do you need?" hint={HINTS[kind]} className="sm:col-span-2">
            <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as ProviderRequestKind)} className="w-full">
              {PROVIDER_REQUEST_KINDS.map((k) => (
                <NativeSelectOption key={k} value={k}>
                  {PROVIDER_REQUEST_KIND_LABELS[k]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {dated && (
            <>
              <Field label={kind === "schedule_change" ? "Starting" : "Date"}>
                <DateField value={fromDate} onValueChange={setFromDate} min={todayLocal()} />
              </Field>
              <Field label="Last day" optional hint="For more than one day in a row.">
                <DateField value={toDate} onValueChange={setToDate} min={fromDate || todayLocal()} />
              </Field>
            </>
          )}
          <div className="space-y-2 sm:col-span-2">
            <NoPatientInfo value={details} />
            <Field label="Details" optional={dated} hint="Clinic hours, location, anything that helps. Never patient information.">
              <Textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={3} maxLength={2000} />
            </Field>
          </div>
          <div className="flex gap-stack sm:col-span-2">
            <Button type="submit" loading={saving} disabled={!ready}>
              Send request
            </Button>
            <Button type="button" variant="ghost" onClick={onDone}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
