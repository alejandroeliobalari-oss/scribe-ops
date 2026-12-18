/**
 * Owned by workstream 7. Training schedule builder (PEO1, docs/adr/0019): put a trainee on some of
 * a trainer's upcoming Shifts as Training Shifts (shadow or reverse shadow), and see every
 * trainee's progress toward their Solo From date.
 */
import { useState } from "react";
import { GraduationCap, Plus, Trash2 } from "lucide-react";
import { Link } from "react-router";
import { TRAINING_KINDS, TRAINING_KIND_LABELS, type TrainingKind } from "@scribe-ops/shared";
import { useQuery } from "@tanstack/react-query";
import type { CalendarLookups } from "@scribe-ops/shared";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { DataTable } from "@/components/ui/data-table";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Progress } from "@/components/ui/progress";
import { formatDay, formatTime } from "@/features/calendar/lib";
import { del, get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { post, useAct, useTrainerShifts, useTraining } from "@/features/attendance/api";
import { errText } from "@/features/people/scribe-panel";
import { trainerFit } from "@scribe-ops/shared";
import { useTrainers } from "@/features/talent/api";
import { SignoffsCard, SkillsMatrixCard, TrainersCard } from "@/features/talent/training-cards";

export function TrainingPage() {
  const q = useTraining();
  const toast = useToast();
  const [planning, setPlanning] = useState(false);
  const remove = useAct((shiftId: string) => del(`/api/people/training/${shiftId}`), ["shift"]);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Training"
        description="Where each trainee is on the way to solo. A training shift puts the trainee with a trainer on the trainer's own shift."
        actions={
          <Button onClick={() => setPlanning(true)}>
            <Plus /> Plan training
          </Button>
        }
      />
      {/* PPL12: lead with trainee progress; the forms wait behind buttons. */}
      <Card>
        <CardHeader>
          <CardTitle>Trainees</CardTitle>
          <CardDescription>Scribes before their solo date, or in training on the onboarding board.</CardDescription>
        </CardHeader>
        <CardContent>
          {q.isPending ? (
            <Skeleton className="h-24" />
          ) : q.isError ? (
            <QueryError message="Couldn't load trainees." onRetry={() => q.refetch()} />
          ) : !q.data?.trainees.length ? (
            <EmptyState icon={GraduationCap} title="No trainees right now">
              Set a scribe's Solo From date or onboarding stage to see them here.
            </EmptyState>
          ) : (
            <ul className="grid gap-group sm:grid-cols-2 xl:grid-cols-3">
              {q.data.trainees.map((t) => {
                const total = t.done + t.scheduled;
                return (
                  <li key={t.scribeId} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-stack text-sm">
                      <Link to={`/scribes/${t.scribeId}`} className="font-medium hover:underline">
                        {t.name}
                      </Link>
                      <span className="text-muted-foreground text-xs">{t.soloFrom ? `Solo ${formatDay(t.soloFrom)}` : "No solo date"}</span>
                    </div>
                    <Progress value={t.done} max={Math.max(1, total)} aria-label={`${t.name} training shifts done`} />
                    <div className="text-muted-foreground text-xs">
                      {t.done} done · {t.scheduled} scheduled
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
      <SignoffsCard />
      <div className="grid items-start gap-group lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <TrainersCard />
        <SkillsMatrixCard />
      </div>
      <section className="space-y-2" aria-labelledby="training-shifts">
        <h2 id="training-shifts" className="text-title-section font-semibold">
          Training shifts
        </h2>
        <Card className="py-0">
          <DataTable
            label="Training shifts"
            rows={q.data?.shifts ?? []}
            getRowId={(s) => s.shiftId}
            loading={q.isPending}
            empty={
              <EmptyState icon={GraduationCap} title="No training shifts planned" action={<Button variant="outline" onClick={() => setPlanning(true)}>Plan training</Button>} />
            }
            defaultSort={{ id: "when", dir: "asc" }}
            columns={[
              {
                id: "when",
                header: "When",
                sortValue: (s) => s.startsAt,
                cell: (s) => (
                  <span className="tabular-nums">
                    {formatDay(new Date(s.startsAt).toLocaleDateString("en-CA", { timeZone: s.timezone }))} · {formatTime(s.startsAt, s.timezone)} to {formatTime(s.endsAt, s.timezone)}
                  </span>
                ),
              },
              { id: "trainee", header: "Trainee", sortValue: (s) => s.traineeName, cell: (s) => <span className="font-medium">{s.traineeName}</span> },
              { id: "trainer", header: "Trainer", sortValue: (s) => s.trainerName, cell: (s) => s.trainerName },
              {
                id: "provider",
                header: "Provider",
                priority: 2,
                sortValue: (s) => s.providerName,
                cell: (s) => (
                  <span className="grid">
                    {s.providerName}
                    <span className="text-muted-foreground text-xs">{s.siteName}</span>
                  </span>
                ),
              },
              { id: "kind", header: "Kind", priority: 3, sortValue: (s) => s.kind, cell: (s) => <Badge variant="secondary">{s.kind === "shadow" ? "Shadow" : "Reverse shadow"}</Badge> },
              {
                id: "actions",
                header: <span className="sr-only">Actions</span>,
                align: "end",
                cardLabel: false,
                cell: (s) => (
                  <Menu label={`Actions for ${s.traineeName}'s training shift`}>
                    <MenuItem destructive onSelect={() => remove.mutate(s.shiftId, { onSuccess: () => toast("Training shift removed") })}>
                      <Trash2 /> Remove training shift
                    </MenuItem>
                  </Menu>
                ),
              },
            ]}
          />
        </Card>
      </section>
      <Dialog open={planning} onOpenChange={setPlanning} aria-labelledby="plan-training-title">
        <Builder onDone={() => setPlanning(false)} />
      </Dialog>
    </div>
  );
}

function Builder({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const lookups = useQuery({ queryKey: liveKey("scribe", "lookups"), queryFn: () => get<CalendarLookups>("/api/shifts/lookups") });
  const scribes = (lookups.data?.scribes ?? []).filter((s) => s.active);
  const [trainee, setTrainee] = useState("");
  const [trainer, setTrainer] = useState("");
  const [kind, setKind] = useState<TrainingKind>("shadow");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const shifts = useTrainerShifts(trainer);
  const create = useAct((body: unknown) => post<{ created: string[] }>("/api/people/training", body), ["shift", "scribe"]);
  const trainers = useTrainers();
  const trainerIds = new Set((trainers.data ?? []).map((t) => t.scribeId));
  const tr = trainers.data?.find((t) => t.scribeId === trainer);
  const pickedDays = (shifts.data ?? []).filter((s) => picked.has(s.id)).map((s) => new Date(new Date(s.startsAt).toLocaleDateString("en-CA", { timeZone: s.timezone }) + "T12:00:00Z").getUTCDay());
  const fit = tr && trainee ? trainerFit(tr, trainee, pickedDays) : null;
  const toggle = (id: string) => setPicked((p) => (p.has(id) ? new Set([...p].filter((x) => x !== id)) : new Set([...p, id])));
  return (
    <>
      <DialogHeader>
        <DialogTitle id="plan-training-title">Plan training</DialogTitle>
        <DialogDescription>Pick a trainee and a trainer, then the trainer's shifts to shadow.</DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="grid gap-stack sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="tr-trainee">Trainee</Label>
            <NativeSelect id="tr-trainee" value={trainee} onChange={(e) => setTrainee(e.target.value)}>
              <option value="">Choose…</option>
              {scribes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label htmlFor="tr-trainer">Trainer</Label>
            <NativeSelect id="tr-trainer" value={trainer} onChange={(e) => (setTrainer(e.target.value), setPicked(new Set()))}>
              <option value="">Choose…</option>
              {trainerIds.size > 0 && (
                <optgroup label="Trainers">
                  {(trainers.data ?? [])
                    .filter((t) => t.scribeId !== trainee)
                    .map((t) => (
                      <option key={t.scribeId} value={t.scribeId}>
                        {t.name} ({t.currentTrainees} of {t.maxTrainees})
                      </option>
                    ))}
                </optgroup>
              )}
              <optgroup label={trainerIds.size ? "Everyone else" : "Scribes"}>
                {scribes
                  .filter((s) => s.id !== trainee && !trainerIds.has(s.id))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
              </optgroup>
            </NativeSelect>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="tr-kind">Kind</Label>
          <NativeSelect id="tr-kind" value={kind} onChange={(e) => setKind(e.target.value as TrainingKind)}>
            {TRAINING_KINDS.map((k) => (
              <option key={k} value={k}>
                {TRAINING_KIND_LABELS[k]}
              </option>
            ))}
          </NativeSelect>
        </div>
        {trainer &&
          (shifts.isPending ? (
            <Skeleton className="h-20" />
          ) : !shifts.data?.length ? (
            <p className="text-sm">This trainer has no upcoming shifts.</p>
          ) : (
            <fieldset className="max-h-72 space-y-1 overflow-y-auto rounded-control border p-2">
              <legend className="sr-only">Trainer's shifts</legend>
              {shifts.data.map((s) => (
                <label key={s.id} className="hover:bg-muted/50 flex cursor-pointer items-center gap-stack rounded-control px-1.5 py-1 text-sm">
                  <input type="checkbox" className="accent-primary size-4" checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
                  <span className="tabular-nums">
                    {formatDay(new Date(s.startsAt).toLocaleDateString("en-CA", { timeZone: s.timezone }))} {formatTime(s.startsAt, s.timezone)}
                  </span>
                  <span className="text-muted-foreground truncate">
                    {s.providerName} · {s.siteName}
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        {fit && !fit.ok && (
          <p className="text-warning-foreground text-sm" role="status">
            {tr!.name} {fit.reason}. You can still add these shifts.
          </p>
        )}
        {trainer && trainerIds.size > 0 && !tr && <p className="text-sm">Not set up as a trainer. Set capacity on their profile or below.</p>}
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button
          disabled={!trainee || !trainer || !picked.size || create.isPending}
          onClick={() =>
            create.mutate(
              { traineeScribeId: trainee, trainerScribeId: trainer, trainerShiftIds: [...picked], kind },
              { onSuccess: (r) => (toast(`${r.created.length} training shift${r.created.length === 1 ? "" : "s"} added`), setPicked(new Set()), onDone()), onError: (e) => toast(errText(e)) },
            )
          }
        >
          Add {picked.size || ""} training shift{picked.size === 1 ? "" : "s"}
        </Button>
      </DialogFooter>
    </>
  );
}
