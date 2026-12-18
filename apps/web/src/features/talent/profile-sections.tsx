/**
 * Scribe profile sections for round two (workstream 5, docs/adr/0029): QAA Evals (chart audits) and provider
 * ratings (PEO3, PEO4), coaching goals (PEO8), training sign-offs as a trainee (PEO5) and trainer
 * capacity (PEO6). Managers only. Free text is patient-safe (docs/adr/0004).
 */
import { useState } from "react";
import { GraduationCap, Plus, Star, Trash2 } from "lucide-react";
import { QAA_CATEGORIES, QAA_CATEGORY_LABELS, QAA_ITEMS, qaaTotal, scaleMax, scaleMin, WEEKDAY_SHORT, signoffComplete } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatDay, todayLocal, useLookups } from "@/features/calendar/lib";
import { del, post } from "@/lib/api";
import { useAct } from "@/features/attendance/api";
import { errText } from "@/features/people/scribe-panel";
import { fmtScore, put, useCoaching, useScribeQuality, useSignoffs, useTrainers } from "./api";
import { CoachingRow, TrendIcon } from "./people-tabs";

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** A tiny line of the last scores, oldest to newest. */
function Sparkline({ values, min, max, target }: { values: number[]; min: number; max: number; target: number }) {
  if (values.length < 2) return null;
  const w = 120;
  const h = 28;
  const y = (v: number) => h - ((v - min) / Math.max(1, max - min)) * h;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${y(v)}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Last ${values.length} scores: ${values.join(", ")}`} className="overflow-visible">
      <line x1={0} x2={w} y1={y(target)} y2={y(target)} className="stroke-muted-foreground" strokeDasharray="3 3" strokeWidth={1} />
      <polyline points={pts} fill="none" className="stroke-primary" strokeWidth={1.75} />
    </svg>
  );
}

const EMPTY_EVAL = () => ({ auditedOn: todayLocal(), score: "", charts: "", providerId: "", note: "", counts: {} as Record<string, number> });

/** One QAA item: its sheet number, label and an infraction count. */
function QaaItemInput({ id, n, label, value, onChange }: { id: string; n: number; label: string; value: number; onChange: (v: number) => void }) {
  return (
    <li className="flex items-center justify-between gap-stack py-1.5">
      <Label htmlFor={`qaa-${id}`} className="text-sm leading-snug font-normal">
        <span className="text-muted-foreground tabular-nums">{n}.</span> {label}
      </Label>
      <Input
        id={`qaa-${id}`}
        type="number"
        inputMode="numeric"
        min={0}
        max={500}
        className="h-8 w-16 shrink-0 text-right tabular-nums"
        value={value || ""}
        placeholder="0"
        onChange={(e) => onChange(Math.max(0, Math.min(500, Math.floor(Number(e.target.value) || 0))))}
      />
    </li>
  );
}

export function QualitySection({ scribeId }: { scribeId: string }) {
  const q = useScribeQuality(scribeId);
  const lookups = useLookups();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_EVAL);
  const counts = Object.fromEntries(Object.entries(form.counts).filter(([, v]) => v > 0));
  const total = qaaTotal(counts);
  const add = useAct(
    () =>
      post("/api/talent/audits", {
        scribeId,
        auditedOn: form.auditedOn,
        score: form.score === "" ? null : Number(form.score),
        charts: Number(form.charts),
        counts,
        providerId: form.providerId || null,
        note: form.note.trim() || undefined,
      }),
    ["scribe"],
  );
  const remove = useAct((id: string) => del(`/api/talent/audits/${id}`), ["scribe"]);
  if (q.isPending) return <Skeleton className="h-32" />;
  if (!q.data) return null;
  const { settings, audits, ratings, summary } = q.data;
  const recent = [...audits]
    .slice(0, 8)
    .reverse()
    .flatMap((a) => (a.score === null ? [] : [a.score]));
  const labelOf = new Map(QAA_ITEMS.map((i) => [i.id, i]));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-stack">
          Quality assurance audits (QAA)
          {summary.belowTarget && <Badge variant="warning">Below target</Badge>}
        </CardTitle>
        <CardDescription>Monthly chart audits: charts reviewed and infractions found, plus provider ratings. Only managers see this.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-stack text-sm">
          {audits[0] && (
            <div>
              <div className="text-muted-foreground text-xs">Last eval</div>
              <div className="text-lg font-semibold tabular-nums">
                {audits[0].deficiencies === 0 ? "No deficiencies" : `${audits[0].deficiencies} ${audits[0].deficiencies === 1 ? "deficiency" : "deficiencies"}`}
              </div>
            </div>
          )}
          {summary.average !== null && (
            <>
              <div>
                <div className="text-muted-foreground text-xs">Average score</div>
                <div className="text-lg font-semibold tabular-nums">{fmtScore(summary.average, settings.qualityScale)}</div>
              </div>
              <TrendIcon trend={summary.trend} />
              <Sparkline values={recent} min={scaleMin(settings.qualityScale)} max={scaleMax(settings.qualityScale)} target={settings.qualityTarget} />
            </>
          )}
          {ratings.length > 0 && (
            <div>
              <div className="text-muted-foreground text-xs">Providers</div>
              <div className="flex items-center gap-inner font-semibold tabular-nums">
                <Star className="fill-warning text-warning size-4" aria-hidden />
                {Math.round((ratings.reduce((n, r) => n + r.rating, 0) / ratings.length) * 10) / 10} / 5
              </div>
            </div>
          )}
        </div>

        {open ? (
          <form
            className="space-y-3 rounded-control border p-3"
            aria-label="New QAA eval"
            onSubmit={(e) => {
              e.preventDefault();
              add.mutate(undefined, {
                onSuccess: () => {
                  setOpen(false);
                  setForm(EMPTY_EVAL());
                  toast("QAA eval saved.");
                },
                onError: (err) => toast(errText(err)),
              });
            }}
          >
            <div className="grid gap-stack sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="audit-charts">Charts reviewed</Label>
                <Input id="audit-charts" type="number" inputMode="numeric" required min={1} max={500} value={form.charts} onChange={(e) => setForm({ ...form, charts: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="audit-date">Evaluated on</Label>
                <Input id="audit-date" type="date" required value={form.auditedOn} max={todayLocal()} onChange={(e) => setForm({ ...form, auditedOn: e.target.value })} />
              </div>
            </div>
            <p className="text-muted-foreground text-xs">Count each infraction. Leave the rest at 0.</p>
            {QAA_CATEGORIES.map((cat) => (
              <fieldset key={cat} className="rounded-control border px-3 pt-1 pb-2">
                <legend className="px-1 text-sm font-medium">{QAA_CATEGORY_LABELS[cat]}</legend>
                <ul className="divide-y">
                  {QAA_ITEMS.filter((i) => i.category === cat).map((i) => (
                    <QaaItemInput key={i.id} {...i} value={form.counts[i.id] ?? 0} onChange={(v) => setForm({ ...form, counts: { ...form.counts, [i.id]: v } })} />
                  ))}
                </ul>
              </fieldset>
            ))}
            <div className="flex items-center justify-between rounded-control bg-muted/60 px-3 py-2 text-sm" aria-live="polite">
              <span className="font-medium">Total infractions</span>
              <span className="font-semibold tabular-nums">{total}</span>
            </div>
            <div className="grid gap-stack sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="audit-score">Score (optional) {settings.qualityScale === "percent" ? "0 to 100" : "1 to 5"}</Label>
                <Input
                  id="audit-score"
                  type="number"
                  inputMode="decimal"
                  min={scaleMin(settings.qualityScale)}
                  max={scaleMax(settings.qualityScale)}
                  step={settings.qualityScale === "percent" ? 0.5 : 1}
                  value={form.score}
                  onChange={(e) => setForm({ ...form, score: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="audit-provider">Provider (optional)</Label>
                <NativeSelect id="audit-provider" value={form.providerId} onChange={(e) => setForm({ ...form, providerId: e.target.value })}>
                  <option value="">Any</option>
                  {lookups.data?.providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-note">Short note (optional)</Label>
              <NoPatientInfo value={form.note} />
              <Textarea id="audit-note" rows={2} maxLength={280} value={form.note} placeholder="e.g. Review of systems missed twice; strong HPI" onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
            <div className="flex gap-stack">
              <Button type="submit" size="sm" disabled={add.isPending || !form.charts}>
                Save
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            <Plus /> Log a QAA eval
          </Button>
        )}

        {audits.length > 0 && (
          <ul className="divide-y text-sm">
            {audits.slice(0, 10).map((a) => {
              const found = Object.entries(a.counts).filter(([, v]) => v > 0);
              return (
                <li key={a.id} className="flex items-start justify-between gap-stack py-row">
                  <div className="min-w-0">
                    <div>
                      <span className={a.deficiencies > 0 ? "text-warning-foreground font-medium tabular-nums" : "font-medium tabular-nums"}>
                        {a.deficiencies === 0 ? "No deficiencies" : `${a.deficiencies} ${a.deficiencies === 1 ? "deficiency" : "deficiencies"}`}
                      </span>
                      <span className="text-muted-foreground">
                        {" "}
                        · {formatDay(a.auditedOn)}
                        {a.charts ? ` · ${a.charts} charts` : ""}
                        {a.score !== null ? ` · score ${fmtScore(a.score, settings.qualityScale)}` : ""}
                        {a.providerName ? ` · ${a.providerName}` : ""} · {a.auditorName}
                      </span>
                    </div>
                    {found.length > 0 && (
                      <ul className="text-muted-foreground mt-0.5 text-xs">
                        {found.map(([k, v]) => (
                          <li key={k}>
                            {v} × {labelOf.get(k)?.label ?? k}
                          </li>
                        ))}
                      </ul>
                    )}
                    {a.note && <div className="text-muted-foreground text-xs break-words">{a.note}</div>}
                  </div>
                  <Button size="icon-sm" variant="ghost" aria-label={`Delete the QAA eval from ${formatDay(a.auditedOn)}`} onClick={() => remove.mutate(a.id, { onError: (e) => toast(errText(e)) })}>
                    <Trash2 />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {ratings.length > 0 && (
          <div className="space-y-1">
            <h3 className="text-title-card font-semibold">Provider ratings</h3>
            <ul className="divide-y text-sm">
              {ratings.slice(0, 8).map((r) => (
                <li key={r.id} className="py-1.5">
                  <span className="font-medium tabular-nums">{r.rating} / 5</span>
                  <span className="text-muted-foreground">
                    {" "}
                    · {r.providerName} · week of {formatDay(r.week)}
                  </span>
                  {r.comment && <div className="text-muted-foreground text-xs">{r.comment}</div>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function CoachingSection({ scribeId }: { scribeId: string }) {
  const q = useCoaching({ scribeId });
  const toast = useToast();
  const [goal, setGoal] = useState("");
  const [followUpOn, setFollowUpOn] = useState(() => new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10));
  const add = useAct(() => post("/api/talent/coaching", { scribeId, goal: goal.trim(), followUpOn }), ["scribe"]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Coaching</CardTitle>
        <CardDescription>Goals with a follow-up date. You get a reminder on the day.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate(undefined, { onSuccess: () => setGoal(""), onError: (err) => toast(errText(err)) });
          }}
        >
          <Label htmlFor={`goal-${scribeId}`}>New goal</Label>
          <NoPatientInfo value={goal} />
          <Input id={`goal-${scribeId}`} value={goal} maxLength={200} placeholder="e.g. Close every chart before leaving the clinic" onChange={(e) => setGoal(e.target.value)} />
          <div className="flex flex-wrap items-end gap-stack">
            <div className="space-y-1">
              <Label htmlFor={`goal-date-${scribeId}`}>Follow up on</Label>
              <Input id={`goal-date-${scribeId}`} type="date" value={followUpOn} min={todayLocal()} onChange={(e) => setFollowUpOn(e.target.value)} className="w-44" />
            </div>
            <Button type="submit" size="sm" disabled={!goal.trim() || add.isPending}>
              <Plus /> Add goal
            </Button>
          </div>
        </form>
        {q.data && q.data.length > 0 && (
          <ul className="divide-y">
            {q.data.map((g) => (
              <CoachingRow key={g.id} g={g} showScribe={false} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Trainee sign-offs on their profile, and trainer capacity when they train others. */
export function TrainingSection({ scribeId, canEdit }: { scribeId: string; canEdit: boolean }) {
  const signoffs = useSignoffs(scribeId);
  const trainers = useTrainers();
  const toast = useToast();
  const me = trainers.data?.find((t) => t.scribeId === scribeId);
  const [max, setMax] = useState<number | null>(null);
  const [days, setDays] = useState<number[] | null>(null);
  const save = useAct(() => put("/api/talent/trainers", { scribeId, maxTrainees: max ?? me?.maxTrainees ?? 1, days: days ?? me?.days ?? [] }), ["scribe"]);
  const stop = useAct(() => del(`/api/talent/trainers/${scribeId}`), ["scribe"]);
  const curDays = days ?? me?.days ?? [];
  const list = signoffs.data ?? [];
  if (!list.length && !canEdit && !me) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          <GraduationCap className="size-4" aria-hidden /> Training
        </CardTitle>
        <CardDescription>Sign-offs from their trainers, and whether they train others.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {list.length > 0 && (
          <ul className="divide-y text-sm">
            {list.slice(0, 8).map((s) => (
              <li key={s.shiftId} className="py-row">
                <div className="flex flex-wrap items-center justify-between gap-stack">
                  <span>
                    {formatDay(s.startsAt.slice(0, 10))} · {s.providerName} · with {s.trainerName}
                  </span>
                  {s.signedAt ? (
                    <Badge variant={signoffComplete(s.items) ? "success" : "warning"}>
                      {s.items.filter((i) => i.checked).length} of {s.items.length}
                    </Badge>
                  ) : (
                    <Badge variant="outline">Not signed off</Badge>
                  )}
                </div>
                {s.note && <div className="text-muted-foreground text-xs">{s.note}</div>}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <fieldset className="space-y-2 rounded-control border p-3">
            <legend className="px-1 text-sm font-medium">Trains others</legend>
            <div className="flex flex-wrap items-end gap-stack">
              <div className="space-y-1">
                <Label htmlFor={`max-${scribeId}`}>Trainees at once</Label>
                <Input id={`max-${scribeId}`} type="number" min={1} max={10} className="w-24" value={max ?? me?.maxTrainees ?? 1} onChange={(e) => setMax(Number(e.target.value) || 1)} />
              </div>
              <div role="group" aria-label="Days they can train" className="flex flex-wrap gap-inner">
                {WEEK_ORDER.map((d) => (
                  <Button
                    key={d}
                    type="button"
                    size="sm"
                    variant={curDays.includes(d) ? "default" : "outline"}
                    aria-pressed={curDays.includes(d)}
                    onClick={() => setDays(curDays.includes(d) ? curDays.filter((x) => x !== d) : [...curDays, d])}
                  >
                    {WEEKDAY_SHORT[d]}
                  </Button>
                ))}
              </div>
            </div>
            <p className="text-muted-foreground text-xs">No days picked means any day.{me ? ` Training ${me.currentTrainees} now.` : ""}</p>
            <div className="flex gap-stack">
              <Button size="sm" disabled={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => toast(me ? "Trainer details saved." : "Added as a trainer."), onError: (e) => toast(errText(e)) })}>
                {me ? "Save" : "Make a trainer"}
              </Button>
              {me && (
                <Button size="sm" variant="ghost" onClick={() => stop.mutate(undefined, { onError: (e) => toast(errText(e)) })}>
                  Stop training others
                </Button>
              )}
            </div>
          </fieldset>
        )}
      </CardContent>
    </Card>
  );
}
