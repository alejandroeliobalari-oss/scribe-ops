/**
 * Owned by workstream 7. Training schedule builder (PEO1, docs/adr/0019): put a trainee on some of
 * a trainer's upcoming Shifts as Training Shifts (shadow or reverse shadow), and see every
 * trainee's progress toward their Solo From date.
 */
import { useState } from "react";
import { GraduationCap, Trash2 } from "lucide-react";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
  const remove = useAct((shiftId: string) => del(`/api/people/training/${shiftId}`), ["shift"]);
  return (
    <div className="space-y-4">
      <PageHeader title="Training" description="Plan who shadows whom. Each training shift puts the trainee with a trainer on the trainer's own shift, and counts toward their solo date." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Builder />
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
              <ul className="space-y-2">
                {q.data.trainees.map((t) => {
                  const total = t.done + t.scheduled;
                  const pct = total ? Math.round((t.done / total) * 100) : 0;
                  return (
                    <li key={t.scribeId} className="space-y-1">
                      <div className="flex justify-between text-sm">
                        <span className="font-medium">{t.name}</span>
                        <span className="text-muted-foreground text-xs">{t.soloFrom ? `Solo ${formatDay(t.soloFrom)}` : "No solo date"}</span>
                      </div>
                      <div className="bg-muted h-2 overflow-hidden rounded-full" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${t.name} training shifts done`}>
                        <div className="bg-primary h-full" style={{ width: `${pct}%` }} />
                      </div>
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
      </div>
      <SignoffsCard />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <TrainersCard />
        <SkillsMatrixCard />
      </div>
      <Card className="py-0">
        {!q.data?.shifts.length ? (
          <EmptyState icon={GraduationCap} title="No training shifts planned" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Trainee</TableHead>
                <TableHead>Trainer</TableHead>
                <TableHead>Provider</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead className="sr-only">Remove</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {q.data.shifts.map((s) => (
                <TableRow key={s.shiftId}>
                  <TableCell className="tabular-nums">
                    {formatDay(new Date(s.startsAt).toLocaleDateString("en-CA", { timeZone: s.timezone }))} · {formatTime(s.startsAt, s.timezone)} to {formatTime(s.endsAt, s.timezone)}
                  </TableCell>
                  <TableCell className="font-medium">{s.traineeName}</TableCell>
                  <TableCell>{s.trainerName}</TableCell>
                  <TableCell>
                    {s.providerName}
                    <div className="text-muted-foreground text-xs">{s.siteName}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{s.kind === "shadow" ? "Shadow" : "Reverse shadow"}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button size="icon" variant="ghost" aria-label={`Remove ${s.traineeName}'s training shift`} onClick={() => remove.mutate(s.shiftId, { onSuccess: () => toast("Training shift removed") })}>
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function Builder() {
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
    <Card>
      <CardHeader>
        <CardTitle>Plan training</CardTitle>
        <CardDescription>Pick a trainee and a trainer, then the trainer's shifts to shadow.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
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
            <p className="text-muted-foreground text-sm">This trainer has no upcoming shifts.</p>
          ) : (
            <fieldset className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2">
              <legend className="sr-only">Trainer's shifts</legend>
              {shifts.data.map((s) => (
                <label key={s.id} className="hover:bg-muted/50 flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-sm">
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
        {trainer && trainerIds.size > 0 && !tr && <p className="text-muted-foreground text-sm">Not set up as a trainer. Set capacity on their profile or below.</p>}
        <Button
          disabled={!trainee || !trainer || !picked.size || create.isPending}
          onClick={() =>
            create.mutate(
              { traineeScribeId: trainee, trainerScribeId: trainer, trainerShiftIds: [...picked], kind },
              { onSuccess: (r) => (toast(`${r.created.length} training shift${r.created.length === 1 ? "" : "s"} added`), setPicked(new Set())), onError: (e) => toast(errText(e)) },
            )
          }
        >
          Add {picked.size || ""} training shift{picked.size === 1 ? "" : "s"}
        </Button>
      </CardContent>
    </Card>
  );
}
