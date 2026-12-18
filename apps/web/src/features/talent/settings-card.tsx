/**
 * Settings > People (workstream 5, docs/adr/0029): chart quality scale and target (PEO3), hiring
 * numbers (PEO2), trainer sign-off checklist (PEO5) and departed scribe data cleanup (ADM6).
 */
import { useEffect, useState } from "react";
import { DEFAULT_PEOPLE_SETTINGS, QUALITY_SCALES, QUALITY_SCALE_LABELS, type PeopleSettings } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatDay } from "@/features/calendar/lib";
import { post } from "@/lib/api";
import { useCan } from "@/lib/auth";
import { useAct } from "@/features/attendance/api";
import { errText } from "@/features/people/scribe-panel";
import { put, useCleanup, usePeopleSettings } from "./api";

function Num({ id, label, value, min, max, onChange, hint }: { id: string; label: string; value: number; min: number; max: number; onChange: (n: number) => void; hint?: string }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" inputMode="numeric" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-28" />
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

export function PeopleSettingsSection() {
  const q = usePeopleSettings();
  const toast = useToast();
  const [form, setForm] = useState<PeopleSettings>(DEFAULT_PEOPLE_SETTINGS);
  const [items, setItems] = useState("");
  useEffect(() => {
    if (q.data) {
      setForm(q.data);
      setItems(q.data.signoffItems.join("\n"));
    }
  }, [q.data]);
  const save = useAct(
    () =>
      put("/api/talent/settings", {
        ...form,
        signoffItems: items
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      }),
    ["scribe"],
  );
  const set = <K extends keyof PeopleSettings>(k: K, v: PeopleSettings[K]) => setForm((f) => ({ ...f, [k]: v }));
  if (q.isPending) return <Skeleton className="h-48" />;
  return (
    <section className="space-y-4">
      <h2 id="people" className="scroll-mt-6 text-title-section font-semibold">
        People
      </h2>
      <Card>
        <CardHeader>
          <CardTitle>Quality, hiring and training</CardTitle>
          <CardDescription>How quality assurance audit (QAA) eval scores work, the numbers behind the hiring planner, and what trainers tick after each training shift.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(undefined, { onSuccess: () => toast("People settings saved."), onError: (err) => toast(errText(err)) });
            }}
          >
            <fieldset className="flex flex-wrap gap-group">
              <legend className="mb-2 text-sm font-medium">QAA eval scores (optional)</legend>
              <div className="space-y-1">
                <Label htmlFor="ps-scale">Score as</Label>
                <NativeSelect
                  id="ps-scale"
                  value={form.qualityScale}
                  onChange={(e) => {
                    const scale = e.target.value as PeopleSettings["qualityScale"];
                    setForm((f) => ({ ...f, qualityScale: scale, qualityTarget: scale === "points" ? 4 : 90 }));
                  }}
                  className="w-48"
                >
                  {QUALITY_SCALES.map((s) => (
                    <option key={s} value={s}>
                      {QUALITY_SCALE_LABELS[s]}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <Num id="ps-target" label="Target" value={form.qualityTarget} min={form.qualityScale === "percent" ? 0 : 1} max={form.qualityScale === "percent" ? 100 : 5} onChange={(n) => set("qualityTarget", n)} hint="Averages below it are flagged." />
            </fieldset>
            <fieldset className="flex flex-wrap gap-group">
              <legend className="mb-2 text-sm font-medium">Hiring planner</legend>
              <Num id="ps-hours" label="Hours a week per scribe" value={form.hoursPerScribe} min={4} max={60} onChange={(n) => set("hoursPerScribe", n)} />
              <Num id="ps-train" label="Weeks of training" value={form.trainingWeeks} min={0} max={26} onChange={(n) => set("trainingWeeks", n)} hint="Start to solo." />
              <Num id="ps-recruit" label="Weeks to recruit" value={form.recruitingWeeks} min={0} max={26} onChange={(n) => set("recruitingWeeks", n)} hint="Offer to start." />
            </fieldset>
            <fieldset className="space-y-3">
              <legend className="mb-2 text-sm font-medium">Trainer sign-off</legend>
              <Num id="ps-signoffs" label="Full sign-offs before Solo From is suggested" value={form.signoffsForSolo} min={1} max={20} onChange={(n) => set("signoffsForSolo", n)} />
              <div className="max-w-form space-y-1">
                <Label htmlFor="ps-items">Checklist, one item per line</Label>
                <NoPatientInfo value={items} />
                <Textarea id="ps-items" rows={5} value={items} onChange={(e) => setItems(e.target.value)} />
              </div>
            </fieldset>
            <fieldset className="space-y-1">
              <legend className="mb-2 text-sm font-medium">Departed scribes</legend>
              <Num
                id="ps-cleanup"
                label="Remove phone and personal email after (months)"
                value={form.cleanupMonths}
                min={1}
                max={36}
                onChange={(n) => set("cleanupMonths", n)}
                hint="Counted from the last day available. Shifts, hours and attendance are kept."
              />
            </fieldset>
            <Button type="submit" disabled={save.isPending}>
              Save
            </Button>
          </form>
        </CardContent>
      </Card>
      <CleanupCard />
    </section>
  );
}

function CleanupCard() {
  const q = useCleanup();
  const toast = useToast();
  const canRun = useCan("edit_directory");
  const run = useAct(() => post<{ removed: number }>("/api/talent/cleanup/run"), ["scribe"]);
  if (!q.data) return null;
  const { due, upcoming, done, months } = q.data;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Departed scribe data</CardTitle>
        <CardDescription>Every night, Roster removes the phone and personal email of scribes whose last day available was more than {months} months ago.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {due.length > 0 ? (
          <div className="space-y-2">
            <p>
              Due now: {due.map((d) => d.name).join(", ")}.
            </p>
            {canRun && (
              <Button size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate(undefined, { onSuccess: (r) => toast(`Removed personal details for ${r.removed}.`), onError: (e) => toast(errText(e)) })}>
                Remove now
              </Button>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground">No requirements due right now.</p>
        )}
        {upcoming.length > 0 && (
          <p className="text-muted-foreground">
            Next: {upcoming.map((u) => `${u.name} on ${formatDay(u.on)}`).join(", ")}.
          </p>
        )}
        {done.length > 0 && (
          <details>
            <summary className="cursor-pointer">Already removed ({done.length})</summary>
            <ul className="text-muted-foreground pt-1">
              {done.map((d) => (
                <li key={d.scribeId}>
                  {d.name}, {formatDay(d.removedAt.slice(0, 10))}
                </li>
              ))}
            </ul>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
