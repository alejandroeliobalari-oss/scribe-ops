/**
 * Owned by workstream 7. Onboarding and people (docs/adr/0019): the onboarding board from offer to
 * solo, requirements expiring, offboarding checklists for Scribes leaving, and retention risk.
 */
import { useSearchParams } from "react-router";
import { AlertTriangle, BadgeCheck, LogOut, UserPlus } from "lucide-react";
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
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDay } from "@/features/calendar/lib";
import { api } from "@/lib/api";
import { useAct, useOffboarding, useOnboarding, useRequirements, useRetention } from "@/features/attendance/api";
import { REQ_VARIANT, errText } from "@/features/people/scribe-panel";
import { CoachingTab, HiringTab, QualityTab } from "@/features/talent/people-tabs";

const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

export function PeoplePage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "onboarding";
  const req = useRequirements();
  const off = useOffboarding();
  const risk = useRetention();
  const openOff = (off.data ?? []).filter((o) => o.items.some((i) => !i.doneAt)).length;
  return (
    <div className="space-y-4">
      <PageHeader title="Onboarding and people" description="New scribes from offer to solo, badges and trainings that expire, who is leaving, who to hire, chart quality and coaching." />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="onboarding">Onboarding</TabsTrigger>
          <TabsTrigger value="requirements">
            Requirements {!!req.data?.due.filter((d) => d.state !== "missing").length && <TabsCount>{req.data.due.filter((d) => d.state !== "missing").length}</TabsCount>}
          </TabsTrigger>
          <TabsTrigger value="offboarding">Offboarding {openOff > 0 && <TabsCount>{openOff}</TabsCount>}</TabsTrigger>
          <TabsTrigger value="retention">Retention {!!risk.data?.length && <TabsCount>{risk.data.length}</TabsCount>}</TabsTrigger>
          <TabsTrigger value="hiring">Hiring</TabsTrigger>
          <TabsTrigger value="quality">Quality</TabsTrigger>
          <TabsTrigger value="coaching">Coaching</TabsTrigger>
        </TabsList>
        <TabsContent value="onboarding" className="pt-4">
          <Board />
        </TabsContent>
        <TabsContent value="requirements" className="pt-4">
          <RequirementsDue />
        </TabsContent>
        <TabsContent value="offboarding" className="pt-4">
          <Offboarding />
        </TabsContent>
        <TabsContent value="retention" className="pt-4">
          <Retention />
        </TabsContent>
        <TabsContent value="hiring" className="pt-4">
          <HiringTab />
        </TabsContent>
        <TabsContent value="quality" className="pt-4">
          <QualityTab />
        </TabsContent>
        <TabsContent value="coaching" className="pt-4">
          <CoachingTab />
        </TabsContent>
      </Tabs>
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
      <Card>
        <EmptyState icon={UserPlus} title="Nobody is onboarding">
          Open a scribe on the Scribes page and set their onboarding stage to put them on this board.
        </EmptyState>
      </Card>
    );
  return (
    <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">
      {ONBOARDING_STAGES.map((stage) => {
        const cards = q.data.filter((c) => c.stage === stage);
        return (
          <section key={stage} aria-labelledby={`col-${stage}`} className="bg-muted/40 space-y-2 rounded-lg p-2">
            <h2 id={`col-${stage}`} className="flex items-center justify-between px-1 text-sm font-semibold">
              {ONBOARDING_STAGE_LABELS[stage]} <span className="text-muted-foreground text-xs tabular-nums">{cards.length}</span>
            </h2>
            {cards.map((c) => (
              <BoardCard key={c.scribeId} c={c} />
            ))}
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
    <Card className="py-0">
      <CardContent className="space-y-1.5 px-3 py-2.5">
        <div className="text-sm font-medium">{c.name}</div>
        <div className="flex flex-wrap gap-1">
          {c.stalled && (
            <Badge variant="warning">
              <AlertTriangle /> {c.daysInStage} days here
            </Badge>
          )}
          {c.requirementsDue > 0 && <Badge variant="destructive">{c.requirementsDue} requirement{c.requirementsDue === 1 ? "" : "s"} missing</Badge>}
          {c.shadowShifts > 0 && <Badge variant="secondary">{c.shadowShifts} training shifts</Badge>}
        </div>
        <div className="text-muted-foreground text-xs">
          {c.startDate ? `Starts ${formatDay(c.startDate)}` : ""}
          {c.soloFrom ? ` · Solo ${formatDay(c.soloFrom)}` : ""}
          {!c.stalled && c.daysInStage != null ? ` · ${c.daysInStage} d in stage` : ""}
        </div>
        <NativeSelect
          aria-label={`Move ${c.name}`}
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
        <QueryError message="Couldn't load requirements." onRetry={() => q.refetch()} />
      </Card>
    );
  const due = q.data?.due ?? [];
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-sm">
        Tracking {q.data?.types.map((t) => t.name).join(", ")}. Set dates on each scribe's profile; change the list in Settings. Scribes are reminded before anything expires.
      </p>
      {!due.length ? (
        <Card>
          <EmptyState icon={BadgeCheck} title="Everyone is up to date" />
        </Card>
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Scribe</TableHead>
                <TableHead>Requirement</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Expires</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {due.map((r) => (
                <TableRow key={`${r.scribeId}-${r.typeId}`}>
                  <TableCell className="font-medium">{r.scribeName}</TableCell>
                  <TableCell>{r.name}</TableCell>
                  <TableCell>
                    <Badge variant={REQ_VARIANT[r.state]}>{REQUIREMENT_STATE_LABELS[r.state]}</Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">{r.expiresOn ? formatDay(r.expiresOn) : "–"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
        <EmptyState icon={LogOut} title="Nobody is leaving">
          A checklist starts here when a scribe's Last Day Available is confirmed.
        </EmptyState>
      </Card>
    );
  return (
    <div className="grid gap-3 lg:grid-cols-2">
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
                <li key={i.key} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    id={`ob-${o.scribeId}-${i.key}`}
                    className="accent-primary size-4"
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
                <div className="flex flex-wrap gap-1.5 pt-1">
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
      <p className="text-muted-foreground text-sm">Hours dropping and more dropped shifts, time off or call-outs often come before a resignation. A check-in now can help.</p>
      {!q.data?.length ? (
        <Card>
          <EmptyState icon={BadgeCheck} title="Nobody stands out right now" />
        </Card>
      ) : (
        <div className="space-y-2">
          {q.data.map((r) => (
            <Card key={r.scribeId} className="py-0">
              <CardContent className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
                <div>
                  <div className="font-medium">{r.name}</div>
                  <ul className="text-muted-foreground text-sm">
                    {r.reasons.map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                </div>
                <Badge variant={r.level === "high" ? "destructive" : "warning"}>{r.level === "high" ? "High" : "Watch"}</Badge>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
