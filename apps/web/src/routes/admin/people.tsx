/**
 * Owned by workstream 7. Onboarding and people (docs/adr/0019): the onboarding board from offer to
 * solo, requirements expiring, offboarding checklists for Scribes leaving, and retention risk.
 */
import { useState } from "react";
import { Link } from "react-router";
import { AlertTriangle, BadgeCheck, LogOut } from "lucide-react";
import {
  ONBOARDING_STAGES,
  ONBOARDING_STAGE_LABELS,
  REQUIREMENT_STATE_LABELS,
  type OnboardingCard,
  type OnboardingStage,
} from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTable } from "@/components/ui/data-table";
import { PageTabs } from "@/components/ui/page-tabs";
import { useSectionTab } from "@/features/people/section-tab";
import { TabsContent } from "@/components/ui/tabs";
import { LeavingSoonCard } from "@/components/assistant/leaving-soon-card";
import { LdaRequestsCard } from "@/components/assistant/lda-requests-card";
import { cn } from "@/lib/utils";
import { formatDay } from "@/features/calendar/lib";
import { api } from "@/lib/api";
import { useAct, useOffboarding, useOnboarding, useRequirements, useRetention } from "@/features/attendance/api";
import { REQ_VARIANT, errText } from "@/features/people/scribe-panel";
import { CoachingTab, HiringTab, QualityTab } from "@/features/talent/people-tabs";
import { DetailsTab, InvitesTab } from "@/features/onboarding/people-tabs";

const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

const TABS = ["onboarding", "invites", "details", "leaving", "requirements", "offboarding", "retention", "hiring", "quality", "coaching"] as const;

export function PeoplePage() {
  // Sections live in the address (#leaving), so Today and Review can link straight to one.
  const [tab, setTab] = useSectionTab(TABS, "onboarding");
  const req = useRequirements();
  const off = useOffboarding();
  const risk = useRetention();
  const openOff = (off.data ?? []).filter((o) => o.items.some((i) => !i.doneAt)).length;
  const dueCount = req.data?.due.filter((d) => d.state !== "missing").length ?? 0;
  return (
    <div className="space-y-4">
      <PageHeader title="Onboarding and people" description="Move new scribes from offer to solo, and keep track of who is leaving, expiring badges and trainings, hiring, chart quality and coaching." />
      <PageTabs
        label="People sections"
        value={tab}
        onValueChange={setTab}
        items={[
          { value: "onboarding", label: "Onboarding" },
          { value: "invites", label: "Invites" },
          { value: "details", label: "Details check" },
          { value: "leaving", label: "Leaving" },
          { value: "requirements", label: "Credentials", count: dueCount },
          { value: "offboarding", label: "Offboarding", count: openOff },
          { value: "retention", label: "Retention", count: risk.data?.length },
          { value: "hiring", label: "Hiring" },
          { value: "quality", label: "Quality" },
          { value: "coaching", label: "Coaching" },
        ]}
      >
        <TabsContent value="onboarding" className="pt-2">
          <Board />
        </TabsContent>
        <TabsContent value="invites" className="pt-2">
          <InvitesTab />
        </TabsContent>
        <TabsContent value="details" className="pt-2">
          <DetailsTab />
        </TabsContent>
        <TabsContent value="leaving" className="grid items-start gap-group pt-2 lg:grid-cols-2">
          {/* Moved from Review (W5, CVG16): Review keeps only suggestions. */}
          <LeavingSoonCard />
          <LdaRequestsCard />
        </TabsContent>
        <TabsContent value="requirements" className="pt-2">
          <RequirementsDue />
        </TabsContent>
        <TabsContent value="offboarding" className="pt-2">
          <Offboarding />
        </TabsContent>
        <TabsContent value="retention" className="pt-2">
          <Retention />
        </TabsContent>
        <TabsContent value="hiring" className="pt-2">
          <HiringTab />
        </TabsContent>
        <TabsContent value="quality" className="pt-2">
          <QualityTab />
        </TabsContent>
        <TabsContent value="coaching" className="pt-2">
          <CoachingTab />
        </TabsContent>
      </PageTabs>
    </div>
  );
}

function Board() {
  const q = useOnboarding();
  if (q.isPending) return <Skeleton className="h-48" />;
  if (q.isError)
    return (
      <Card className="py-0">
        <QueryError message="Couldn't load onboarding." onRetry={() => q.refetch()} />
      </Card>
    );
  if (!q.data?.length)
    return (
      <div className="space-y-3">
        <p className="text-sm">
          Nobody is onboarding. Open a scribe and set their onboarding stage under People to put them on this board.
        </p>
        <BoardColumns cards={[]} />
      </div>
    );
  return <BoardColumns cards={q.data} />;
}

/**
 * PPL13: a column per stage. Drag a card to another column with a mouse; on phones and from the
 * keyboard, the stage menu on each card does the same.
 */
function BoardColumns({ cards }: { cards: OnboardingCard[] }) {
  const toast = useToast();
  const [over, setOver] = useState<OnboardingStage | null>(null);
  const move = useAct(({ scribeId, stage }: { scribeId: string; stage: OnboardingStage }) => put(`/api/people/scribes/${scribeId}/onboarding`, { stage }), ["scribe"]);
  return (
    <div className="grid gap-stack md:grid-cols-3 xl:grid-cols-5">
      {ONBOARDING_STAGES.map((stage) => {
        const inStage = cards.filter((c) => c.stage === stage);
        return (
          <section
            key={stage}
            aria-labelledby={`col-${stage}`}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes("text/x-roster-scribe")) return;
              e.preventDefault();
              setOver(stage);
            }}
            onDragLeave={() => setOver((o) => (o === stage ? null : o))}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const id = e.dataTransfer.getData("text/x-roster-scribe");
              const card = cards.find((c) => c.scribeId === id);
              if (!card || card.stage === stage) return;
              move.mutate({ scribeId: id, stage }, { onSuccess: () => toast(`${card.name} moved to ${ONBOARDING_STAGE_LABELS[stage]}.`), onError: (err) => toast(errText(err)) });
            }}
            className={cn("bg-muted/40 min-h-24 space-y-2 rounded-card p-2 transition-colors", over === stage && "selected")}
          >
            <h2 id={`col-${stage}`} className="flex items-center justify-between px-1 text-title-card font-semibold">
              {ONBOARDING_STAGE_LABELS[stage]} <span className="text-muted-foreground text-xs tabular-nums">{inStage.length}</span>
            </h2>
            {inStage.map((c) => (
              <BoardCard key={c.scribeId} c={c} />
            ))}
            {!inStage.length && <p className="text-muted-foreground px-1 text-xs">Drag a card here</p>}
          </section>
        );
      })}
    </div>
  );
}

function BoardCard({ c }: { c: OnboardingCard }) {
  const toast = useToast();
  const move = useAct((stage: OnboardingStage | null) => put(`/api/people/scribes/${c.scribeId}/onboarding`, { stage }), ["scribe"]);
  return (
    <Card
      className="py-0 pointer-fine:cursor-grab active:cursor-grabbing"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("text/x-roster-scribe", c.scribeId);
        e.dataTransfer.effectAllowed = "move";
      }}
    >
      <CardContent className="space-y-1.5 px-3 py-2.5">
        <Link to={`/scribes/${c.scribeId}`} className="text-sm font-medium hover:underline">
          {c.name}
        </Link>
        <div className="flex flex-wrap gap-inner">
          {c.stalled && (
            <Badge variant="attention">
              <AlertTriangle /> {c.daysInStage}&nbsp;days here
            </Badge>
          )}
          {c.requirementsDue > 0 && <Badge variant="attention">{c.requirementsDue} requirement{c.requirementsDue === 1 ? "" : "s"} missing</Badge>}
          {c.shadowShifts > 0 && <Badge variant="secondary">{c.shadowShifts} training shifts</Badge>}
        </div>
        <div className="text-muted-foreground text-xs">
          {c.startDate ? `Starts ${formatDay(c.startDate)}` : ""}
          {c.soloFrom ? ` · Solo ${formatDay(c.soloFrom)}` : ""}
          {!c.stalled && c.daysInStage != null ? ` · ${c.daysInStage} d in stage` : ""}
        </div>
        <NativeSelect
          aria-label={`Stage for ${c.name}`}
          value={c.stage}
          onChange={(e) => move.mutate((e.target.value || null) as OnboardingStage | null, { onError: (err) => toast(errText(err)) })}
          className="h-8 text-xs"
        >
          {ONBOARDING_STAGES.map((s) => (
            <option key={s} value={s}>
              {ONBOARDING_STAGE_LABELS[s]}
            </option>
          ))}
          <option value="">Done, take off the board</option>
        </NativeSelect>
      </CardContent>
    </Card>
  );
}

function RequirementsDue() {
  const q = useRequirements();
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError)
    return (
      <Card className="py-0">
        <QueryError message="Couldn't load credentials." onRetry={() => q.refetch()} />
      </Card>
    );
  const due = q.data?.due ?? [];
  return (
    <div className="space-y-3">
      <p className="text-sm">
        Tracking {q.data?.types.map((t) => t.name).join(", ")}. Set dates on each scribe's profile, or approve the ones scribes add in Approvals; change the list in
        Settings. Scribes are reminded before anything expires.
      </p>
      {!due.length ? (
        <Card>
          <EmptyState icon={BadgeCheck} title="No credentials due">Badges, trainings and documents show up here before they expire.</EmptyState>
        </Card>
      ) : (
        <Card className="py-0">
          <DataTable
            label="Credentials due"
            rows={due}
            getRowId={(r) => `${r.scribeId}-${r.typeId}`}
            rowHref={(r) => `/scribes/${r.scribeId}`}
            defaultSort={{ id: "expires", dir: "asc" }}
            columns={[
              { id: "scribe", header: "Scribe", sortValue: (r) => r.scribeName, cell: (r) => <span className="font-medium">{r.scribeName}</span> },
              { id: "req", header: "Credential", sortValue: (r) => r.name, cell: (r) => r.name },
              {
                id: "state",
                header: "Status",
                sortValue: (r) => r.state,
                cell: (r) => (
                  <span className="flex flex-wrap gap-inner">
                    <Badge variant={REQ_VARIANT[r.state]}>{REQUIREMENT_STATE_LABELS[r.state]}</Badge>
                    {r.pendingSubmissionId && <Badge variant="attention">New one to approve</Badge>}
                  </span>
                ),
              },
              { id: "expires", header: "Expires", sortValue: (r) => r.expiresOn, cell: (r) => (r.expiresOn ? formatDay(r.expiresOn) : "–") },
            ]}
          />
        </Card>
      )}
    </div>
  );
}

function Offboarding() {
  const q = useOffboarding();
  const toast = useToast();
  const tick = useAct(({ scribeId, key, done }: { scribeId: string; key: string; done: boolean }) => put(`/api/people/offboarding/${scribeId}/${key}`, { done }), ["scribe"]);
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError)
    return (
      <Card className="py-0">
        <QueryError message="Couldn't load offboarding." onRetry={() => q.refetch()} />
      </Card>
    );
  if (!q.data?.length)
    return (
      <Card>
        <EmptyState icon={LogOut} title="No departures">
          A checklist starts here when a scribe's last day available is confirmed.
        </EmptyState>
      </Card>
    );
  return (
    <div className="grid gap-stack lg:grid-cols-2">
      {q.data.map((o) => (
        <Card key={o.scribeId}>
          <CardHeader>
            <CardTitle className="text-base">
              {o.name} <span className="text-muted-foreground text-sm font-normal">last day {formatDay(o.lastDayAvailable)}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul className="space-y-1.5">
              {o.items.map((i) => (
                <li key={i.key} className="flex items-center gap-stack text-sm">
                  <Checkbox
                    id={`ob-${o.scribeId}-${i.key}`}
                    checked={!!i.doneAt}
                    onChange={(e) => tick.mutate({ scribeId: o.scribeId, key: i.key, done: e.target.checked }, { onError: (err) => toast(errText(err)) })}
                  />
                  <label htmlFor={`ob-${o.scribeId}-${i.key}`}>{i.label}</label>
                  {i.doneAt && (
                    <span className="text-muted-foreground text-xs">
                      {formatDay(i.doneAt.slice(0, 10))}
                      {i.doneByName ? ` · ${i.doneByName}` : ""}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {o.shiftsAfterLastDay > 0 && (
              <p className="text-warning-foreground text-sm">
                {o.shiftsAfterLastDay} shift{o.shiftsAfterLastDay === 1 ? " is" : "s are"} still on their schedule after the last day. Reassign them on the calendar.
              </p>
            )}
            {o.providers.length > 0 && (
              <div className="text-sm">
                <div className="text-muted-foreground text-xs">Providers to tell</div>
                <div className="flex flex-wrap gap-inner pt-1">
                  {o.providers.map((p) =>
                    p.email ? (
                      <Button key={p.id} size="sm" variant="outline" asChild>
                        <a href={`mailto:${p.email}?subject=${encodeURIComponent(`Scribe change: ${o.name}`)}`}>{p.name}</a>
                      </Button>
                    ) : (
                      <Badge key={p.id} variant="secondary">
                        {p.name}
                      </Badge>
                    ),
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function Retention() {
  const q = useRetention();
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.isError)
    return (
      <Card className="py-0">
        <QueryError message="Couldn't load retention." onRetry={() => q.refetch()} />
      </Card>
    );
  return (
    <div className="space-y-3">
      <p className="text-sm">Hours dropping and more dropped shifts, time off or call-outs often come before a resignation. A check-in now can help.</p>
      {!q.data?.length ? (
        <Card>
          <EmptyState icon={BadgeCheck} title="No scribes to check in with">Scribes whose hours drop or who drop more shifts show up here.</EmptyState>
        </Card>
      ) : (
        <div className="space-y-2">
          {q.data.map((r) => (
            <Card key={r.scribeId} className="py-0">
              <CardContent className="flex flex-wrap items-start justify-between gap-stack px-4 py-3">
                <div>
                  <div className="font-medium">{r.name}</div>
                  <ul className="text-muted-foreground text-sm">
                    {r.reasons.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
                <Badge variant={r.level === "high" ? "attention" : "secondary"}>{r.level === "high" ? "High" : "Watch"}</Badge>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
