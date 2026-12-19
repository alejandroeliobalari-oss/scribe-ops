/**
 * One client's page for the Senior Account Manager (ideas round three, workstream 4,
 * docs/adr/0045): health and dates (SAM1, SAM6), concerns (SAM3), meeting log (SAM4), new
 * provider pipeline (SAM5) and staffing risk (SAM7). Opened from Clients > Overview.
 */
import { useState } from "react";
import { Link, useParams } from "react-router";
import { BarChart3, CalendarClock, FileText, MessageSquare, Plus, Trash2, UserPlus, Users } from "lucide-react";
import {
  CONCERN_STATUSES,
  HEALTH_WEIGHTS,
  CONCERN_STATUS_LABELS,
  MEETING_KINDS,
  MEETING_KIND_LABELS,
  PIPELINE_STAGES,
  PIPELINE_STAGE_LABELS,
  STAFFING_RISK_KINDS,
  STAFFING_RISK_LABELS,
  type ClientSuccessDetail,
  type ConcernStatus,
  type ConcernView,
  type PipelineStage,
  type PipelineView,
} from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useConfirm } from "@/components/confirm";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { PageTabs, usePageTab } from "@/components/ui/page-tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Stat } from "@/components/ui/stat";
import { TabsContent } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { del, patch, post } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { useDocumentTitle } from "@/lib/use-document-title";
import { todayLocal } from "@/features/directory/shared";
import { errText, pct, put, useAct } from "@/features/client-reports/api";
import { CS, csKeys, useClientSuccess } from "@/features/client-success/api";
import { CoverageTrend, HealthBadge, HealthWeights } from "@/features/client-success/overview";
import { ClientAsksTab, ClientEmailTab, ClientVoiceTab } from "@/features/client-tools/client-tabs";

const TABS = ["health", "concerns", "meetings", "providers", "risk", "asks", "voice", "email"] as const;
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export function ClientPage() {
  const { id = "" } = useParams();
  const q = useClientSuccess(id);
  const [tab, setTab] = usePageTab(TABS, "health");
  const d = q.data;
  useDocumentTitle(d ? d.row.name : "Client");
  return (
    <div className="space-y-4">
      {q.isPending && <Skeleton className="h-64" />}
      {q.isError && <QueryError message={errText(q.error)} onRetry={() => q.refetch()} />}
      {d && (
        <>
          <PageHeader
            title={d.row.name}
            description={<HealthBadge health={d.row.health} />}
            actions={
              <div className="flex flex-wrap gap-inner">
                <Button asChild variant="outline" size="sm">
                  <Link to={`/business-review/${id}`}>
                    <FileText /> Business review pack
                  </Link>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <Link to={`/clients/${id}/dashboard`}>
                    <BarChart3 /> Client dashboard
                  </Link>
                </Button>
              </div>
            }
          />
          <PageTabs
            label="Client sections"
            value={tab}
            onValueChange={setTab}
            items={[
              { value: "health", label: "Health" },
              { value: "concerns", label: "Concerns", count: d.row.openConcerns },
              { value: "meetings", label: "Meetings" },
              { value: "providers", label: "New providers", count: d.row.pipelineOpen },
              { value: "risk", label: "Staffing risk", count: d.risks.length },
              { value: "asks", label: "Requests" },
              { value: "voice", label: "Client voice" },
              { value: "email", label: "Monthly email" },
            ]}
          >
            <TabsContent value="health" className="space-y-4">
              <HealthTab d={d} />
            </TabsContent>
            <TabsContent value="concerns" className="space-y-4">
              <ConcernsTab d={d} />
            </TabsContent>
            <TabsContent value="meetings" className="space-y-4">
              <MeetingsTab d={d} />
            </TabsContent>
            <TabsContent value="providers" className="space-y-4">
              <PipelineTab d={d} />
            </TabsContent>
            <TabsContent value="risk" className="space-y-4">
              <RiskTab d={d} />
            </TabsContent>
            <TabsContent value="asks" className="space-y-4">
              <ClientAsksTab clientId={id} clientName={d.row.name} />
            </TabsContent>
            <TabsContent value="voice" className="space-y-4">
              <ClientVoiceTab clientId={id} clientName={d.row.name} />
            </TabsContent>
            <TabsContent value="email" className="space-y-4">
              <ClientEmailTab clientId={id} clientName={d.row.name} />
            </TabsContent>
          </PageTabs>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Health and dates (SAM1, SAM2, SAM6)

function HealthTab({ d }: { d: ClientSuccessDetail }) {
  const r = d.row;
  const month = r.months.at(-1)!;
  return (
    <>
      <div className="grid grid-cols-2 gap-stack sm:grid-cols-4">
        <Stat label="Health" value={r.health.score} unit="of 100" />
        <Stat label="Coverage this month" value={pct(r.coverageThisMonth)} hint={`${r.hasCommitment ? "Commitment" : "Default target"} ${r.targetPct}%`} />
        <Stat label="Hours this month" value={r.hoursThisMonth.toLocaleString()} hint={`${month.covered} of ${month.shifts} shifts so far`} />
        <Stat label="Open concerns" value={r.openConcerns} hint={r.overdueConcerns ? `${r.overdueConcerns} overdue` : "None overdue"} />
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            <h2>What's affecting health</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {r.health.reasons.length ? (
            <ul className="space-y-1.5">
              {r.health.reasons.map((x) => (
                <li key={x.factor} className="flex items-start justify-between gap-group">
                  <span>{x.text}</span>
                  <span className="text-muted-foreground shrink-0 tabular-nums">−{x.points}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>Nothing to worry about right now.</p>
          )}
          <details className="rounded-card border p-3">
            <summary className="cursor-pointer font-medium">How health is worked out</summary>
            <div className="mt-2">
              <HealthWeights weights={HEALTH_WEIGHTS} />
            </div>
          </details>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-stack space-y-0">
          <CardTitle className="text-base">
            <h2>Coverage, last 6 months</h2>
          </CardTitle>
          <CoverageTrend months={r.months} target={r.targetPct} />
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-3 gap-stack sm:grid-cols-6">
            {r.months.map((m) => (
              <div key={m.month} className="rounded-card border p-2">
                <div className="text-muted-foreground text-xs">{monthName(m.month)}</div>
                <div className="font-semibold tabular-nums">{pct(m.coverage)}</div>
                <div className="text-muted-foreground text-xs tabular-nums">{m.hours.toLocaleString()} h</div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
      <DatesCard d={d} />
    </>
  );
}

function DatesCard({ d }: { d: ClientSuccessDetail }) {
  const canEdit = useCan("edit_directory");
  const toast = useToast();
  const [renewal, setRenewal] = useState(d.row.renewalOn ?? "");
  const [review, setReview] = useState(d.row.nextReviewOn ?? "");
  const save = useAct(() => put(`${CS}/clients/${d.row.id}/dates`, { renewalOn: renewal || null, nextReviewOn: review || null }), csKeys(d.row.id));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          <h2 className="flex items-center gap-inner">
            <CalendarClock className="size-4" aria-hidden /> Contract and review dates
          </h2>
        </CardTitle>
        <CardDescription>You get a reminder 60 days and 14 days before each date.</CardDescription>
      </CardHeader>
      <CardContent>
        {canEdit ? (
          <form
            className="grid gap-stack sm:grid-cols-[1fr_1fr_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(undefined, { onSuccess: () => toast("Dates saved."), onError: (err) => toast(errText(err)) });
            }}
          >
            <Field label="Contract renewal" optional>
              <DateField value={renewal} onValueChange={setRenewal} shortcuts={false} />
            </Field>
            <Field label="Next business review" optional>
              <DateField value={review} onValueChange={setReview} shortcuts={false} />
            </Field>
            <Button type="submit" variant="outline" loading={save.isPending}>
              Save dates
            </Button>
          </form>
        ) : (
          <dl className="grid gap-1 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Contract renewal</dt>
              <dd>{d.row.renewalOn ? formatDate(d.row.renewalOn, "dayYear") : "Not set"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Next business review</dt>
              <dd>{d.row.nextReviewOn ? formatDate(d.row.nextReviewOn, "dayYear") : "Not set"}</dd>
            </div>
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Concerns (SAM3)

const STATUS_BADGE: Record<ConcernStatus, "open" | "requested" | "done"> = { open: "open", in_progress: "requested", resolved: "done" };

function ConcernsTab({ d }: { d: ClientSuccessDetail }) {
  const [adding, setAdding] = useState(false);
  const open = d.concerns.filter((c) => c.status !== "resolved");
  const resolved = d.concerns.filter((c) => c.status === "resolved");
  return (
    <>
      {adding ? (
        <ConcernForm d={d} onDone={() => setAdding(false)} />
      ) : (
        <Button onClick={() => setAdding(true)}>
          <Plus /> Log a concern
        </Button>
      )}
      {d.concerns.length === 0 && !adding && (
        <EmptyState icon={MessageSquare} title="No concerns logged">
          When {d.row.name} raises something, log it here with an owner and a due date. Open ones show in the business review pack.
        </EmptyState>
      )}
      {open.length > 0 && (
        <section aria-labelledby="concerns-open" className="space-y-2">
          <h2 id="concerns-open" className="font-semibold">
            Open ({open.length})
          </h2>
          {open.map((c) => (
            <ConcernCard key={c.id} c={c} d={d} />
          ))}
        </section>
      )}
      {resolved.length > 0 && (
        <section aria-labelledby="concerns-done" className="space-y-2">
          <h2 id="concerns-done" className="font-semibold">
            Resolved ({resolved.length})
          </h2>
          {resolved.map((c) => (
            <ConcernCard key={c.id} c={c} d={d} />
          ))}
        </section>
      )}
    </>
  );
}

function ConcernForm({ d, onDone }: { d: ClientSuccessDetail; onDone: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [raisedOn, setRaisedOn] = useState(todayLocal());
  const [providerId, setProviderId] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [dueOn, setDueOn] = useState("");
  const save = useAct(
    () => post(`${CS}/clients/${d.row.id}/concerns`, { title, details: details || null, raisedOn, providerId: providerId || null, ownerId: ownerId || null, dueOn: dueOn || null }),
    csKeys(d.row.id),
  );
  return (
    <Card>
      <CardContent className="pt-4">
        <form
          className="grid gap-stack sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(undefined, { onSuccess: () => (toast("Concern logged."), onDone()), onError: (err) => toast(errText(err)) });
          }}
        >
          <Field label="What's the concern?" className="sm:col-span-2">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} autoFocus />
          </Field>
          <div className="space-y-2 sm:col-span-2">
            <NoPatientInfo value={`${title} ${details}`} />
            <Field label="Details" optional>
              <Textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={2000} rows={3} />
            </Field>
          </div>
          <Field label="Raised on">
            <DateField value={raisedOn} onValueChange={setRaisedOn} max={todayLocal()} />
          </Field>
          <Field label="Provider" optional>
            <NativeSelect value={providerId} onChange={(e) => setProviderId(e.target.value)} className="w-full">
              <NativeSelectOption value="">Not about one provider</NativeSelectOption>
              {d.providers.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Owner" hint="Leave it to make it yours.">
            <NativeSelect value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className="w-full">
              <NativeSelectOption value="">Me</NativeSelectOption>
              {d.owners.map((o) => (
                <NativeSelectOption key={o.id} value={o.id}>
                  {o.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Due" hint="Leave it for a week from today. The owner is reminded when it's overdue.">
            <DateField value={dueOn} onValueChange={setDueOn} min={todayLocal()} />
          </Field>
          <div className="flex gap-stack sm:col-span-2">
            <Button type="submit" loading={save.isPending} disabled={!title.trim()}>
              Save concern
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

function ConcernCard({ c, d }: { c: ConcernView; d: ClientSuccessDetail }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<ConcernStatus>(c.status);
  const [ownerId, setOwnerId] = useState(c.owner?.id ?? "");
  const [dueOn, setDueOn] = useState(c.dueOn ?? "");
  const [resolution, setResolution] = useState(c.resolution ?? "");
  const [shared, setShared] = useState(c.sharedResolution ?? "");
  const keys = csKeys(d.row.id);
  const save = useAct(
    () => patch(`${CS}/clients/${d.row.id}/concerns/${c.id}`, { status, ownerId: ownerId || null, dueOn: dueOn || null, resolution: resolution || null, sharedResolution: shared || null }),
    keys,
  );
  const remove = useAct(() => del(`${CS}/clients/${d.row.id}/concerns/${c.id}`), keys);
  return (
    <Card>
      <CardContent className="space-y-2 pt-4 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-stack">
          <div className="min-w-0">
            <div className="font-medium">{c.title}</div>
            <div className="text-muted-foreground text-xs">
              Raised {formatDate(c.raisedOn)}
              {c.provider && ` · ${c.provider.name}`}
              {c.owner ? ` · ${c.owner.name}` : " · no owner"}
              {c.status === "resolved" ? ` · resolved in ${c.days} ${c.days === 1 ? "day" : "days"}` : c.dueOn ? ` · due ${formatDate(c.dueOn)}` : ""}
            </div>
          </div>
          <div className="flex flex-wrap gap-inner">
            {c.source === "client" && <Badge variant="info">From the client</Badge>}
            {c.overdue && <Badge variant="attention">Overdue</Badge>}
            <Badge variant={STATUS_BADGE[c.status]}>{CONCERN_STATUS_LABELS[c.status]}</Badge>
          </div>
        </div>
        {c.details && <p className="whitespace-pre-line">{c.details}</p>}
        {c.resolution && !editing && (
          <p>
            <span className="font-medium">Resolution:</span> {c.resolution}
          </p>
        )}
        {c.sharedResolution && !editing && (
          <p className="text-muted-foreground">
            <span className="font-medium">The client sees:</span> {c.sharedResolution}
          </p>
        )}
        {editing ? (
          <form
            className="grid gap-stack border-t pt-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(undefined, { onSuccess: () => (toast("Concern updated."), setEditing(false)), onError: (err) => toast(errText(err)) });
            }}
          >
            <Field label="Status">
              <NativeSelect value={status} onChange={(e) => setStatus(e.target.value as ConcernStatus)} className="w-full">
                {CONCERN_STATUSES.map((s) => (
                  <NativeSelectOption key={s} value={s}>
                    {CONCERN_STATUS_LABELS[s]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Owner">
              <NativeSelect value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className="w-full">
                <NativeSelectOption value="">No owner</NativeSelectOption>
                {d.owners.map((o) => (
                  <NativeSelectOption key={o.id} value={o.id}>
                    {o.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Due" optional>
              <DateField value={dueOn} onValueChange={setDueOn} shortcuts={false} />
            </Field>
            <div className="space-y-2 sm:col-span-3">
              <NoPatientInfo value={`${resolution} ${shared}`} />
              <Field label="What was done" optional hint="For managers only.">
                <Textarea value={resolution} onChange={(e) => setResolution(e.target.value)} maxLength={2000} rows={2} />
              </Field>
            </div>
            <Field label="What the client sees" optional hint="Shown to the client's logins when they raised it themselves. Leave empty to share nothing." className="sm:col-span-3">
              <Textarea value={shared} onChange={(e) => setShared(e.target.value)} maxLength={1000} rows={2} />
            </Field>
            <div className="flex flex-wrap gap-stack sm:col-span-3">
              <Button type="submit" size="sm" loading={save.isPending}>
                Save
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-destructive ml-auto"
                onClick={async () =>
                  (await confirm({ title: "Delete this concern?", description: "It goes from the client page and the business review pack. To keep a record, resolve it instead.", confirmLabel: "Delete concern", destructive: true })) &&
                  remove.mutate(undefined, { onSuccess: () => toast("Concern deleted."), onError: (err) => toast(errText(err)) })
                }
              >
                <Trash2 /> Delete
              </Button>
            </div>
          </form>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)} aria-label={`Update ${c.title}`}>
            Update
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Meeting log (SAM4)

function MeetingsTab({ d }: { d: ClientSuccessDetail }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [metOn, setMetOn] = useState(todayLocal());
  const [kind, setKind] = useState<(typeof MEETING_KINDS)[number]>("meeting");
  const [attendees, setAttendees] = useState("");
  const [notes, setNotes] = useState("");
  const [followUpOn, setFollowUpOn] = useState("");
  const [followUp, setFollowUp] = useState("");
  const keys = csKeys(d.row.id);
  const save = useAct(
    () => post(`${CS}/clients/${d.row.id}/meetings`, { metOn, kind, attendees: attendees || null, notes, followUpOn: followUpOn || null, followUp: followUp || null }),
    keys,
  );
  const remove = useAct((meetingId: string) => del(`${CS}/clients/${d.row.id}/meetings/${meetingId}`), keys);
  const reset = () => {
    setAdding(false);
    setNotes("");
    setAttendees("");
    setFollowUp("");
    setFollowUpOn("");
  };
  return (
    <>
      {adding ? (
        <Card>
          <CardContent className="pt-4">
            <form
              className="grid gap-stack sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate(undefined, { onSuccess: () => (toast(followUpOn ? "Saved, with a follow-up task." : "Meeting saved."), reset()), onError: (err) => toast(errText(err)) });
              }}
            >
              <Field label="Date">
                <DateField value={metOn} onValueChange={setMetOn} max={todayLocal()} />
              </Field>
              <Field label="Kind">
                <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="w-full">
                  {MEETING_KINDS.map((k) => (
                    <NativeSelectOption key={k} value={k}>
                      {MEETING_KIND_LABELS[k]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="Who was there" optional className="sm:col-span-2">
                <Input value={attendees} onChange={(e) => setAttendees(e.target.value)} maxLength={500} placeholder="e.g. Practice manager, Dr. Lin" />
              </Field>
              <div className="space-y-2 sm:col-span-2">
                <NoPatientInfo value={`${notes} ${followUp}`} />
                <Field label="Notes">
                  <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} rows={4} required />
                </Field>
              </div>
              <Field label="Follow up on" optional hint="Adds a task for the account manager, due that day.">
                <DateField value={followUpOn} onValueChange={setFollowUpOn} min={todayLocal()} />
              </Field>
              <Field label="Follow up about" optional>
                <Input value={followUp} onChange={(e) => setFollowUp(e.target.value)} maxLength={200} placeholder="e.g. send the staffing plan" />
              </Field>
              <div className="flex gap-stack sm:col-span-2">
                <Button type="submit" loading={save.isPending} disabled={!notes.trim()}>
                  Save meeting
                </Button>
                <Button type="button" variant="ghost" onClick={reset}>
                  Cancel
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : (
        <Button onClick={() => setAdding(true)}>
          <Plus /> Log a meeting or call
        </Button>
      )}
      {d.meetings.length === 0 && !adding && (
        <EmptyState icon={Users} title="No meetings logged">
          Keep notes from each call or visit with {d.row.name}. A follow-up date adds a task so nothing slips.
        </EmptyState>
      )}
      <ul className="space-y-2">
        {d.meetings.map((m) => (
          <li key={m.id}>
            <Card>
              <CardContent className="space-y-1.5 pt-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-stack">
                  <div>
                    <div className="font-medium">
                      {MEETING_KIND_LABELS[m.kind]} · {formatDate(m.metOn, "dayYear")}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {m.attendees ? `With ${m.attendees}` : "No attendees noted"}
                      {m.by && ` · logged by ${m.by}`}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    aria-label={`Delete the ${formatDate(m.metOn)} notes`}
                    onClick={async () =>
                      (await confirm({ title: "Delete these notes?", description: "Any follow-up task stays on the Tasks page.", confirmLabel: "Delete notes", destructive: true })) &&
                      remove.mutate(m.id, { onSuccess: () => toast("Notes deleted."), onError: (err) => toast(errText(err)) })
                    }
                  >
                    <Trash2 />
                  </Button>
                </div>
                <p className="whitespace-pre-line">{m.notes}</p>
                {m.followUpOn && (
                  <p className="text-muted-foreground text-xs">
                    Follow up {formatDate(m.followUpOn)}
                    {m.followUp && `: ${m.followUp}`} {m.taskDone ? "· done" : m.taskId ? "· on Tasks" : ""}
                  </p>
                )}
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}

// ---------------------------------------------------------------------------
// New provider pipeline (SAM5)

const STAGE_BADGE: Record<PipelineStage, "requested" | "open" | "draft" | "done" | "cancelled"> = {
  requested: "requested",
  hiring: "open",
  training: "draft",
  live: "done",
  cancelled: "cancelled",
};

function PipelineTab({ d }: { d: ClientSuccessDetail }) {
  const canEdit = useCan("edit_directory");
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [siteId, setSiteId] = useState("");
  const [divisionId, setDivisionId] = useState("");
  const [wantedFrom, setWantedFrom] = useState("");
  const [notes, setNotes] = useState("");
  const save = useAct(
    () => post(`${CS}/clients/${d.row.id}/pipeline`, { providerName: name, specialty: specialty || null, siteId: siteId || null, divisionId: divisionId || null, wantedFrom: wantedFrom || null, notes: notes || null }),
    csKeys(d.row.id),
  );
  const reset = () => {
    setAdding(false);
    setName("");
    setSpecialty("");
    setNotes("");
    setWantedFrom("");
  };
  const active = d.pipeline.filter((p) => p.stage !== "live" && p.stage !== "cancelled");
  const done = d.pipeline.filter((p) => p.stage === "live" || p.stage === "cancelled");
  return (
    <>
      {canEdit &&
        (adding ? (
          <Card>
            <CardContent className="pt-4">
              <form
                className="grid gap-stack sm:grid-cols-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  save.mutate(undefined, { onSuccess: () => (toast("Added as requested."), reset()), onError: (err) => toast(errText(err)) });
                }}
              >
                <Field label="Provider" hint="Their name, or the role if you don't know it yet.">
                  <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} autoFocus />
                </Field>
                <Field label="Specialty" optional>
                  <Input value={specialty} onChange={(e) => setSpecialty(e.target.value)} maxLength={80} />
                </Field>
                <Field label="Site" optional>
                  <NativeSelect value={siteId} onChange={(e) => setSiteId(e.target.value)} className="w-full">
                    <NativeSelectOption value="">Not decided</NativeSelectOption>
                    {d.sites.map((s) => (
                      <NativeSelectOption key={s.id} value={s.id}>
                        {s.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field label="Division" optional>
                  <NativeSelect value={divisionId} onChange={(e) => setDivisionId(e.target.value)} className="w-full">
                    <NativeSelectOption value="">Not decided</NativeSelectOption>
                    {d.divisions.map((v) => (
                      <NativeSelectOption key={v.id} value={v.id}>
                        {v.name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </Field>
                <Field label="Wanted from" optional>
                  <DateField value={wantedFrom} onValueChange={setWantedFrom} shortcuts={false} />
                </Field>
                <div className="space-y-2 sm:col-span-2">
                  <NoPatientInfo value={notes} />
                  <Field label="Notes" optional>
                    <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} rows={2} />
                  </Field>
                </div>
                <div className="flex gap-stack sm:col-span-2">
                  <Button type="submit" loading={save.isPending} disabled={!name.trim()}>
                    Add provider
                  </Button>
                  <Button type="button" variant="ghost" onClick={reset}>
                    Cancel
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        ) : (
          <Button onClick={() => setAdding(true)}>
            <UserPlus /> Add a requested provider
          </Button>
        ))}
      {d.pipeline.length === 0 && !adding && (
        <EmptyState icon={UserPlus} title="No new providers in the works">
          When {d.row.name} asks for a new provider, track them here from request to their first covered clinic.
        </EmptyState>
      )}
      {active.length > 0 && (
        <section aria-labelledby="pipe-active" className="space-y-2">
          <h2 id="pipe-active" className="font-semibold">
            In progress ({active.length})
          </h2>
          {active.map((p) => (
            <PipelineCard key={p.id} p={p} d={d} canEdit={canEdit} />
          ))}
        </section>
      )}
      {done.length > 0 && (
        <section aria-labelledby="pipe-done" className="space-y-2">
          <h2 id="pipe-done" className="font-semibold">
            Live or cancelled ({done.length})
          </h2>
          {done.map((p) => (
            <PipelineCard key={p.id} p={p} d={d} canEdit={canEdit} />
          ))}
        </section>
      )}
    </>
  );
}

function PipelineCard({ p, d, canEdit }: { p: PipelineView; d: ClientSuccessDetail; canEdit: boolean }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [goingLive, setGoingLive] = useState(false);
  const [providerId, setProviderId] = useState(p.provider?.id ?? "");
  const keys = csKeys(d.row.id);
  const move = useAct((body: { stage: PipelineStage; providerId?: string }) => patch(`${CS}/clients/${d.row.id}/pipeline/${p.id}`, body), keys);
  const remove = useAct(() => del(`${CS}/clients/${d.row.id}/pipeline/${p.id}`), keys);
  const setStage = (stage: PipelineStage) => {
    if (stage === "live" && !p.provider) return setGoingLive(true);
    move.mutate({ stage }, { onSuccess: () => toast(`Moved to ${PIPELINE_STAGE_LABELS[stage].toLowerCase()}.`), onError: (err) => toast(errText(err)) });
  };
  return (
    <Card>
      <CardContent className="space-y-2 pt-4 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-stack">
          <div className="min-w-0">
            <div className="font-medium">
              {p.provider?.name ?? p.providerName}
              {p.specialty && <span className="text-muted-foreground font-normal"> · {p.specialty}</span>}
            </div>
            <div className="text-muted-foreground text-xs">
              {[p.site?.name, p.division?.name, p.wantedFrom && `wanted from ${formatDate(p.wantedFrom)}`].filter(Boolean).join(" · ") || "No site or division yet"}
              {p.source === "client" && " · asked for by the client"}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-inner">
            {p.slow && <Badge variant="attention">Slow</Badge>}
            <Badge variant={STAGE_BADGE[p.stage]}>
              {PIPELINE_STAGE_LABELS[p.stage]} · {p.daysInStage} {p.daysInStage === 1 ? "day" : "days"}
            </Badge>
          </div>
        </div>
        {p.notes && <p className="whitespace-pre-line">{p.notes}</p>}
        <p className="text-muted-foreground text-xs">
          {PIPELINE_STAGES.filter((s) => p.stageDates[s])
            .map((s) => `${PIPELINE_STAGE_LABELS[s]} ${formatDate(p.stageDates[s]!)}`)
            .join(" → ")}
        </p>
        {canEdit && (
          <div className="flex flex-wrap items-end gap-stack">
            <Field label="Stage">
              <NativeSelect value={p.stage} onChange={(e) => setStage(e.target.value as PipelineStage)} disabled={move.isPending} aria-label={`Stage for ${p.providerName}`}>
                {PIPELINE_STAGES.map((s) => (
                  <NativeSelectOption key={s} value={s}>
                    {PIPELINE_STAGE_LABELS[s]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive"
              aria-label={`Remove ${p.providerName}`}
              onClick={async () =>
                (await confirm({ title: `Remove ${p.providerName}?`, description: "To keep the history, set the stage to Cancelled instead.", confirmLabel: "Remove", destructive: true })) &&
                remove.mutate(undefined, { onError: (err) => toast(errText(err)) })
              }
            >
              <Trash2 />
            </Button>
          </div>
        )}
        {goingLive && (
          <form
            className="flex flex-wrap items-end gap-stack border-t pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              move.mutate({ stage: "live", providerId }, { onSuccess: () => (toast("Live."), setGoingLive(false)), onError: (err) => toast(errText(err)) });
            }}
          >
            <Field label="Which provider in Roster?" hint="Add them on the Providers page first if they're not listed.">
              <NativeSelect value={providerId} onChange={(e) => setProviderId(e.target.value)} required>
                <NativeSelectOption value="">Pick a provider</NativeSelectOption>
                {d.providers.map((x) => (
                  <NativeSelectOption key={x.id} value={x.id}>
                    {x.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Button type="submit" size="sm" disabled={!providerId} loading={move.isPending}>
              Mark live
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setGoingLive(false)}>
              Cancel
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Staffing risk (SAM7)

function RiskTab({ d }: { d: ClientSuccessDetail }) {
  if (!d.risks.length)
    return (
      <EmptyState icon={Users} title="No staffing risks">
        Every provider with upcoming clinics has at least two scribes who know them, no regular scribe leaves in the next 60 days, and nobody is still in training.
      </EmptyState>
    );
  return (
    <>
      {STAFFING_RISK_KINDS.map((k) => {
        const list = d.risks.filter((r) => r.kind === k);
        if (!list.length) return null;
        return (
          <Card key={k}>
            <CardHeader>
              <CardTitle className="text-base">
                <h2>
                  {STAFFING_RISK_LABELS[k]} ({list.length})
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1.5 text-sm">
                {list.map((r, i) => (
                  <li key={`${k}-${i}`} className="flex flex-wrap items-baseline justify-between gap-stack">
                    <span>{r.text}</span>
                    {r.scribe && (
                      <Link to={`/scribes/${r.scribe.id}`} className="text-link text-xs">
                        Open {r.scribe.name}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })}
    </>
  );
}
