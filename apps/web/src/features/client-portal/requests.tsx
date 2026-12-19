/**
 * The client portal's Requests tab (docs/adr/0046): ask for coverage (CLI3) and raise a concern
 * (CLI4), each with what happened to it. Asks become a Task for the account manager (and a new
 * provider joins the pipeline); concerns go into the concerns tracker with an owner (ADR 0045).
 * The client only reads the status and what the account manager chooses to share.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MessageSquareWarning, Plus, UserPlus } from "lucide-react";
import {
  CONCERN_STATUS_LABELS,
  COVERAGE_ASK_KINDS,
  COVERAGE_ASK_KIND_LABELS,
  COVERAGE_ASK_STATUS_LABELS,
  type ConcernStatus,
  type CoverageAskKind,
  type CoverageAskStatus,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { post } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { todayLocal } from "@/features/directory/shared";
import { errText } from "@/features/client-reports/api";
import { CT, MINE_KEYS, useMyAsks, useMyConcerns, useMyPicks } from "@/features/client-tools/api";

const ASK_BADGE: Record<CoverageAskStatus, Status> = { received: "requested", in_progress: "open", done: "done", declined: "cancelled" };
const CONCERN_BADGE: Record<ConcernStatus, Status> = { open: "requested", in_progress: "open", resolved: "done" };
const CLIENT_CONCERN_LABELS: Record<ConcernStatus, string> = { ...CONCERN_STATUS_LABELS, open: "Received" };

function useRefreshMine() {
  const qc = useQueryClient();
  return () => MINE_KEYS.forEach((k) => qc.invalidateQueries({ queryKey: k }));
}

export function RequestsView() {
  return (
    <div className="space-y-6">
      <AskSection />
      <ConcernSection />
    </div>
  );
}

// ---- CLI3 Ask for coverage

function AskSection() {
  const asks = useMyAsks();
  const [adding, setAdding] = useState(false);
  return (
    <section aria-labelledby="asks-title" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-stack">
        <div>
          <h2 id="asks-title" className="text-lg font-semibold">
            Ask for coverage
          </h2>
          <p className="text-muted-foreground text-sm">A scribe for a new provider, or for an extra clinic day. Your account manager gets it straight away.</p>
        </div>
        {!adding && (
          <Button onClick={() => setAdding(true)}>
            <Plus /> Ask for coverage
          </Button>
        )}
      </div>
      {adding && <AskForm onDone={() => setAdding(false)} />}
      {asks.isPending ? (
        <Skeleton className="h-20" />
      ) : asks.isError ? (
        <QueryError className="rounded-card border" message="Couldn't load your requests." onRetry={() => asks.refetch()} />
      ) : asks.data.length === 0 ? (
        !adding && (
          <EmptyState icon={UserPlus} title="No requests yet">
            Ask here when a new provider joins or a provider adds a clinic day.
          </EmptyState>
        )
      ) : (
        <ul className="space-y-2" aria-label="Your requests">
          {asks.data.map((a) => (
            <li key={a.id}>
              <Card>
                <CardContent className="space-y-1 pt-4 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-inner">
                    <span className="font-medium">
                      {a.kind === "new_provider" ? "New provider" : "Extra clinic day"}: {a.what}
                    </span>
                    <StatusBadge status={ASK_BADGE[a.status]}>{COVERAGE_ASK_STATUS_LABELS[a.status]}</StatusBadge>
                  </div>
                  <p className="text-muted-foreground">
                    From {formatDate(a.fromDate)}
                    {a.toDate && a.toDate !== a.fromDate ? ` to ${formatDate(a.toDate)}` : ""}
                    {a.site ? ` at ${a.site}` : ""} · asked {formatDate(a.askedOn)}
                    {a.askedBy ? ` by ${a.askedBy}` : ""}
                    {a.pipelineStage && a.status === "in_progress" ? ` · ${a.pipelineStage.toLowerCase()}` : ""}
                  </p>
                  {a.statusNote && <p className="bg-muted rounded-control p-2">{a.statusNote}</p>}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AskForm({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const refresh = useRefreshMine();
  const picks = useMyPicks();
  const [kind, setKind] = useState<CoverageAskKind>("new_provider");
  const [providerName, setProviderName] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [providerId, setProviderId] = useState("");
  const [siteId, setSiteId] = useState("");
  const [fromDate, setFromDate] = useState(todayLocal());
  const [toDate, setToDate] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const ready = kind === "new_provider" ? !!providerName.trim() : !!providerId;
  const submit = async () => {
    setSaving(true);
    try {
      await post(`${CT}/mine/asks`, {
        kind,
        providerName: kind === "new_provider" ? providerName : null,
        specialty: kind === "new_provider" ? specialty || null : null,
        providerId: kind === "extra_day" ? providerId : null,
        siteId: siteId || null,
        fromDate,
        toDate: toDate || null,
        notes: notes || null,
      });
      refresh();
      toast("Sent. Your account manager will be in touch.");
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
          <div className="grid gap-1.5 sm:col-span-2">
            <span className="text-sm font-medium" id="ask-kind">
              What do you need?
            </span>
            <ToggleGroup aria-labelledby="ask-kind">
              {COVERAGE_ASK_KINDS.map((k) => (
                <ToggleGroupItem key={k} pressed={kind === k} onClick={() => setKind(k)}>
                  {COVERAGE_ASK_KIND_LABELS[k]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          {kind === "new_provider" ? (
            <>
              <Field label="Provider's name" hint="Or the role, if you don't know yet.">
                <Input value={providerName} onChange={(e) => setProviderName(e.target.value)} maxLength={120} autoFocus />
              </Field>
              <Field label="Specialty" optional>
                <Input value={specialty} onChange={(e) => setSpecialty(e.target.value)} maxLength={80} />
              </Field>
            </>
          ) : (
            <Field label="Provider" className="sm:col-span-2">
              <NativeSelect value={providerId} onChange={(e) => setProviderId(e.target.value)} className="w-full">
                <NativeSelectOption value="">Pick a provider</NativeSelectOption>
                {picks.data?.providers.map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label={kind === "new_provider" ? "Starting" : "Clinic day"}>
            <DateField value={fromDate} onValueChange={setFromDate} min={todayLocal()} />
          </Field>
          <Field label={kind === "new_provider" ? "Until" : "Last day"} optional hint={kind === "extra_day" ? "For more than one day in a row." : undefined}>
            <DateField value={toDate} onValueChange={setToDate} min={fromDate || todayLocal()} />
          </Field>
          {(picks.data?.sites.length ?? 0) > 0 && (
            <Field label="Location" optional className="sm:col-span-2">
              <NativeSelect value={siteId} onChange={(e) => setSiteId(e.target.value)} className="w-full">
                <NativeSelectOption value="">Not sure yet</NativeSelectOption>
                {picks.data!.sites.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          <div className="space-y-2 sm:col-span-2">
            <NoPatientInfo value={notes} />
            <Field label="Notes" optional hint="Clinic hours, language, anything that helps us find the right scribe.">
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={1000} />
            </Field>
          </div>
          <div className="flex gap-stack sm:col-span-2">
            <Button type="submit" loading={saving} disabled={!ready || !fromDate}>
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

// ---- CLI4 Raise a concern

function ConcernSection() {
  const concerns = useMyConcerns();
  const [adding, setAdding] = useState(false);
  return (
    <section aria-labelledby="concerns-title" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-stack">
        <div>
          <h2 id="concerns-title" className="text-lg font-semibold">
            Concerns
          </h2>
          <p className="text-muted-foreground text-sm">Tell us when something isn't right. Your account manager owns it until it's resolved.</p>
        </div>
        {!adding && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            <MessageSquareWarning /> Raise a concern
          </Button>
        )}
      </div>
      {adding && <ConcernForm onDone={() => setAdding(false)} />}
      {concerns.isPending ? (
        <Skeleton className="h-20" />
      ) : concerns.isError ? (
        <QueryError className="rounded-card border" message="Couldn't load your concerns." onRetry={() => concerns.refetch()} />
      ) : concerns.data.length === 0 ? (
        !adding && <p className="text-muted-foreground rounded-card border p-4 text-sm">No concerns raised. Good.</p>
      ) : (
        <ul className="space-y-2" aria-label="Your concerns">
          {concerns.data.map((c) => (
            <li key={c.id}>
              <Card>
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-start justify-between gap-inner">
                    <CardTitle className="text-sm">
                      <h3>{c.title}</h3>
                    </CardTitle>
                    <StatusBadge status={CONCERN_BADGE[c.status]}>{CLIENT_CONCERN_LABELS[c.status]}</StatusBadge>
                  </div>
                  <CardDescription>Raised {formatDate(c.raisedOn)}</CardDescription>
                </CardHeader>
                {c.sharedResolution && (
                  <CardContent className="text-sm">
                    <p className="bg-muted rounded-control p-2">{c.sharedResolution}</p>
                  </CardContent>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ConcernForm({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const refresh = useRefreshMine();
  const picks = useMyPicks();
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [raisedOn, setRaisedOn] = useState(todayLocal());
  const [providerId, setProviderId] = useState("");
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setSaving(true);
    try {
      await post("/api/client-success/mine/concerns", { title, details: details || null, raisedOn, providerId: providerId || null });
      refresh();
      toast("Thank you. Your account manager has it.");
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
          <Field label="What happened?" className="sm:col-span-2">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} autoFocus />
          </Field>
          <div className="space-y-2 sm:col-span-2">
            <NoPatientInfo value={`${title} ${details}`} />
            <Field label="Details" optional>
              <Textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={3} maxLength={2000} />
            </Field>
          </div>
          <Field label="When">
            <DateField value={raisedOn} onValueChange={setRaisedOn} max={todayLocal()} />
          </Field>
          <Field label="Provider" optional>
            <NativeSelect value={providerId} onChange={(e) => setProviderId(e.target.value)} className="w-full">
              <NativeSelectOption value="">Not about one provider</NativeSelectOption>
              {picks.data?.providers.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <div className="flex gap-stack sm:col-span-2">
            <Button type="submit" loading={saving} disabled={!title.trim()}>
              Send concern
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
