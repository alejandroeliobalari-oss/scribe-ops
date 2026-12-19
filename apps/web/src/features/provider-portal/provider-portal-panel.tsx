/**
 * Provider portal, on a Provider's page (docs/adr/0051). Every manager who runs the Provider sees
 * what the Provider's team sent and answers it (status and a reply they see, emailed to them).
 * The Senior Account Manager and Senior Chief Scribes also see who can sign in, invite the
 * Provider or someone on their team, and remove a login (Ale, 2026-12-19).
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Mail, Plus, Trash2 } from "lucide-react";
import {
  PROVIDER_REQUEST_STATUSES,
  PROVIDER_REQUEST_STATUS_LABELS,
  providerItemLabel,
  type ProviderRequestStatus,
  type ProviderRequestView,
} from "@scribe-ops/shared";
import { useConfirm } from "@/components/confirm";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { del, patch, post } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDate, formatRelative } from "@/lib/format";
import { errText } from "@/features/client-reports/api";
import { PP, portalLoginsKey, portalRequestsKey, useProviderLogins, useProviderPortalRequests } from "./api";
import { REQUEST_BADGE } from "./requests";

export function ProviderPortalPanel({ providerId, providerName, providerEmail, teamEmails }: { providerId: string; providerName: string; providerEmail: string | null; teamEmails: string[] }) {
  const canInvite = useCan("team");
  return (
    <Card id="portal">
      <CardHeader>
        <CardTitle>Provider portal</CardTitle>
        <CardDescription>What {providerName} and their team see at /provider, and what they've sent us.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <PortalRequests providerId={providerId} />
        {canInvite && <PortalLogins providerId={providerId} providerName={providerName} suggestions={[providerEmail, ...teamEmails].filter((e): e is string => !!e)} />}
      </CardContent>
    </Card>
  );
}

function PortalRequests({ providerId }: { providerId: string }) {
  const q = useProviderPortalRequests(providerId);
  const open = q.data?.filter((r) => r.kind !== "compliment" && (r.status === "received" || r.status === "in_progress")) ?? [];
  const rest = q.data?.filter((r) => !open.includes(r)).slice(0, 10) ?? [];
  return (
    <section className="space-y-2" aria-labelledby={`portal-req-${providerId}`}>
      <h3 id={`portal-req-${providerId}`} className="text-sm font-medium">
        Requests and feedback {open.length > 0 && <Badge variant="secondary">{open.length} waiting</Badge>}
      </h3>
      {q.isPending ? (
        <Skeleton className="h-12" />
      ) : !q.data?.length ? (
        <p className="text-muted-foreground text-sm">Nothing yet. Requests, concerns and thank-yous from the provider portal show here.</p>
      ) : (
        <ul className="space-y-2">
          {[...open, ...rest].map((r) => (
            <PortalRequestRow key={r.id} providerId={providerId} r={r} />
          ))}
        </ul>
      )}
    </section>
  );
}

function PortalRequestRow({ providerId, r }: { providerId: string; r: ProviderRequestView }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [answering, setAnswering] = useState(false);
  const [status, setStatus] = useState<ProviderRequestStatus>(r.status === "received" ? "done" : r.status);
  const [reply, setReply] = useState(r.reply ?? "");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await patch(`${PP}/providers/${providerId}/requests/${r.id}`, { status, reply: reply.trim() || null });
      await qc.invalidateQueries({ queryKey: portalRequestsKey(providerId) });
      toast("Saved. They'll get an email.");
      setAnswering(false);
    } catch (e) {
      toast(errText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <li className="rounded-card border p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-inner">
        <span className="font-medium">
          {providerItemLabel(r.kind)}
          {r.scribeName ? ` · ${r.scribeName}` : ""}
        </span>
        {r.kind === "compliment" ? <StatusBadge status="done">Shout-out sent</StatusBadge> : <StatusBadge status={REQUEST_BADGE[r.status]}>{PROVIDER_REQUEST_STATUS_LABELS[r.status]}</StatusBadge>}
      </div>
      <p className="text-muted-foreground">
        {r.fromDate ? `${formatDate(r.fromDate)}${r.toDate && r.toDate !== r.fromDate ? ` to ${formatDate(r.toDate)}` : ""} · ` : ""}
        {r.createdByName}, {formatRelative(r.createdAt)}
      </p>
      {r.details && <p className="mt-1 whitespace-pre-line">{r.details}</p>}
      {r.reply && !answering && (
        <p className="bg-muted mt-1 rounded-control p-2">
          <span className="font-medium">Reply: </span>
          {r.reply}
        </p>
      )}
      {r.kind === "concern" && <p className="text-muted-foreground mt-1 text-xs">Also on the client's Concerns list.</p>}
      {r.kind !== "compliment" &&
        (answering ? (
          <form
            className="mt-2 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <Field label="Status">
              <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as ProviderRequestStatus)}>
                {PROVIDER_REQUEST_STATUSES.map((s) => (
                  <NativeSelectOption key={s} value={s}>
                    {PROVIDER_REQUEST_STATUS_LABELS[s]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <NoPatientInfo value={reply} />
            <Field label="Reply they see" optional>
              <Textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={2} maxLength={2000} />
            </Field>
            <div className="flex gap-stack">
              <Button type="submit" size="sm" loading={saving}>
                Save and email them
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAnswering(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button size="sm" variant="outline" className="mt-2" onClick={() => setAnswering(true)}>
            {r.reply ? "Change reply" : "Answer"}
          </Button>
        ))}
    </li>
  );
}

function PortalLogins({ providerId, providerName, suggestions }: { providerId: string; providerName: string; suggestions: string[] }) {
  const q = useProviderLogins(providerId, true);
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: portalLoginsKey(providerId) });
  const taken = new Set((q.data ?? []).map((l) => l.email));
  const quick = suggestions.filter((e) => !taken.has(e.toLowerCase()));
  const add = async () => {
    setSaving(true);
    try {
      await post(`${PP}/providers/${providerId}/logins`, { name: name.trim(), email: email.trim(), providerIds: [providerId] });
      await refresh();
      toast(`Invited ${name.trim()}. They get an email with how to sign in.`);
      setAdding(false);
      setName("");
      setEmail("");
    } catch (e) {
      toast(errText(e));
    } finally {
      setSaving(false);
    }
  };
  const remove = async (userId: string, who: string) => {
    if (!(await confirm({ title: `Remove ${who}?`, description: `They can no longer see ${providerName} in the provider portal.`, confirmLabel: "Remove", destructive: true }))) return;
    try {
      await del(`${PP}/providers/${providerId}/logins/${userId}`);
      await refresh();
      toast(`Removed ${who}.`);
    } catch (e) {
      toast(errText(e));
    }
  };
  return (
    <section className="space-y-2" aria-labelledby={`portal-logins-${providerId}`}>
      <div className="flex flex-wrap items-center justify-between gap-inner">
        <h3 id={`portal-logins-${providerId}`} className="text-sm font-medium">
          Who can sign in
        </h3>
        {!adding && (
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus /> Invite
          </Button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">They sign in with a one-time email link, no password. They see this provider's next two weeks, their scribes' names, work email and phone, and time off, and can send requests and feedback.</p>
      {q.isPending ? (
        <Skeleton className="h-10" />
      ) : (
        <ul className="space-y-1">
          {(q.data ?? []).map((l) => (
            <li key={l.userId} className="flex flex-wrap items-center justify-between gap-inner text-sm">
              <span className="min-w-0">
                <span className="font-medium">{l.name}</span> <span className="text-muted-foreground break-all">{l.email}</span>
                {!l.hasSignedIn && <span className="text-muted-foreground"> · invited, not signed in yet</span>}
                {l.providers.length > 1 && <span className="text-muted-foreground"> · also {l.providers.filter((p) => p.id !== providerId).map((p) => p.name).join(", ")}</span>}
              </span>
              <Button size="icon-sm" variant="ghost" aria-label={`Remove ${l.name}`} onClick={() => void remove(l.userId, l.name)}>
                <Trash2 />
              </Button>
            </li>
          ))}
          {q.data?.length === 0 && !adding && <li className="text-muted-foreground text-sm">No one yet.</li>}
        </ul>
      )}
      {adding && (
        <form
          className="grid gap-stack rounded-card border p-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          {quick.length > 0 && (
            <div className="flex flex-wrap gap-inner sm:col-span-2">
              {quick.map((e, i) => (
                <Button
                  key={e}
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setEmail(e);
                    if (!name) setName(i === 0 && suggestions[0] === e ? providerName : "");
                  }}
                >
                  <Mail /> {e}
                </Button>
              ))}
            </div>
          )}
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus />
          </Field>
          <Field label="Work email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <div className="flex gap-stack sm:col-span-2">
            <Button type="submit" size="sm" loading={saving} disabled={!name.trim() || !email.trim()}>
              Send invite
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
