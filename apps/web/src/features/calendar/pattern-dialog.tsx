/** Create or edit a Weekly Pattern (weekly, every N weeks, or nth weekdays of the month). Owned by workstream: Shift calendar and weekly patterns. */
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  GENERATION_WEEKS,
  WEEKDAY_SHORT,
  addDays,
  describeRepeat,
  expandPattern,
  type CalendarLookups, type GenerateResult, type PatternPreview, type WeeklyPatternView } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { patch, post } from "@/lib/api";
import { errorMessage, formatDay, formatTime, todayLocal } from "./lib";
import { ScribeOptions } from "./parts";
import { Field } from "./shift-dialog";

export type PatternDialogState = { mode: "edit"; pattern: WeeklyPatternView } | { mode: "create" } | null;

interface Form {
  siteId: string;
  providerId: string;
  scribeId: string;
  weekdays: number[];
  /** "1".."4" = every N weeks, "monthly" = nth weekdays of the month. */
  repeat: "1" | "2" | "3" | "4" | "monthly";
  monthWeeks: number[];
  startTime: string;
  endTime: string;
  validFrom: string;
  validUntil: string;
  /** Virtual (remote) Shifts (SCH6). */
  remote: boolean;
}

/** Monday-first order for the weekday picker. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const MONTH_WEEKS: [number, string][] = [[1, "1st"], [2, "2nd"], [3, "3rd"], [4, "4th"], [5, "5th"], [-1, "Last"]];

function repeatFields(f: Form) {
  return f.repeat === "monthly"
    ? { repeat: "monthly" as const, everyWeeks: 1, monthWeeks: [...f.monthWeeks].sort((a, b) => (a === -1 ? 9 : a) - (b === -1 ? 9 : b)) }
    : { repeat: "weekly" as const, everyWeeks: Number(f.repeat), monthWeeks: [] };
}

/** The next few dates the pattern lands on, so the Admin can check it before saving. */
function nextDates(f: Form): string[] {
  const from = f.validFrom > todayLocal() ? f.validFrom : todayLocal();
  const p = { ...repeatFields(f), weekdays: f.weekdays, startTime: "12:00", endTime: "13:00", validFrom: f.validFrom, validUntil: f.validUntil || null };
  return expandPattern(p, "UTC", from, addDays(from, 180)).slice(0, 4).map((o) => o.date);
}

export function PatternDialog({
  state,
  lookups,
  onClose,
  onSaved,
}: {
  state: PatternDialogState;
  lookups: CalendarLookups;
  onClose: () => void;
  onSaved: (r: GenerateResult) => void;
}) {
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PatternPreview | null>(null);
  const editing = state?.mode === "edit" ? state.pattern : null;

  useEffect(() => {
    setError(null);
    setPreview(null);
    if (!state) return setForm(null);
    if (state.mode === "edit") {
      const p = state.pattern;
      setForm({
        ...p,
        scribeId: p.scribeId ?? "",
        validUntil: p.validUntil ?? "",
        repeat: p.repeat === "monthly" ? "monthly" : (String(p.everyWeeks || 1) as Form["repeat"]),
        monthWeeks: p.monthWeeks ?? [],
      });
    } else {
      const site = lookups.sites[0];
      setForm({
        siteId: site?.id ?? "",
        providerId: lookups.providers.find((p) => site && p.siteIds.includes(site.id))?.id ?? "",
        scribeId: "",
        weekdays: [1, 2, 3, 4, 5],
        repeat: "1",
        monthWeeks: [1],
        startTime: "08:00",
        endTime: "17:00",
        validFrom: todayLocal(),
        validUntil: "",
        remote: false,
      });
    }
  }, [state, lookups]);

  const save = useMutation({
    mutationFn: (body: object) =>
      editing
        ? patch<{ generated: GenerateResult }>(`/api/patterns/${editing.id}`, body)
        : post<{ generated: GenerateResult }>("/api/patterns", body),
    onSuccess: (r) => {
      onSaved(r.generated);
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });

  const check = useMutation({
    mutationFn: (body: object) => post<PatternPreview>("/api/patterns/preview", editing ? { ...body, id: editing.id } : body),
    onSuccess: (r) => setPreview(r),
    onError: (e) => setError(errorMessage(e)),
  });

  if (!form) return <Dialog open={false} onOpenChange={onClose} />;
  const set = (p: Partial<Form>) => {
    setPreview(null);
    setForm({ ...form, ...p });
  };
  const providers = lookups.providers.filter((p) => p.siteIds.includes(form.siteId) || p.id === form.providerId);
  const toggleDay = (d: number) =>
    set({ weekdays: form.weekdays.includes(d) ? form.weekdays.filter((x) => x !== d) : [...form.weekdays, d] });
  const toggleMonthWeek = (w: number) =>
    set({ monthWeeks: form.monthWeeks.includes(w) ? form.monthWeeks.filter((x) => x !== w) : [...form.monthWeeks, w] });
  const monthly = form.repeat === "monthly";
  const nextOnes = form.weekdays.length && (!monthly || form.monthWeeks.length) ? nextDates(form) : [];

  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()} aria-labelledby="pattern-dialog-title" fullScreenOnPhone>
      <DialogHeader>
        <DialogTitle id="pattern-dialog-title">{editing ? "Edit regular schedule" : "New regular schedule"}</DialogTitle>
        <DialogDescription>
          Shifts are created {GENERATION_WEEKS} weeks ahead. Changes reach future shifts you haven't edited by hand.
        </DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-stack"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          if (!form.providerId) return setError("Pick a provider.");
          if (!form.weekdays.length) return setError("Pick at least one day.");
          if (monthly && !form.monthWeeks.length) return setError("Pick which weeks of the month.");
          const body = {
            ...repeatFields(form),
            siteId: form.siteId,
            providerId: form.providerId,
            scribeId: form.scribeId || null,
            weekdays: [...form.weekdays].sort(),
            startTime: form.startTime,
            endTime: form.endTime,
            validFrom: form.validFrom,
            validUntil: form.validUntil || null,
            remote: form.remote,
          };
          // Pattern change preview (SCH11): show what saving does to future shifts, then save.
          if (!preview) check.mutate(body);
          else save.mutate(body);
        }}
      >
        <div className="grid gap-stack sm:grid-cols-2">
          <Field label="Site" id="pf-site">
            <NativeSelect className="w-full" id="pf-site" value={form.siteId} onChange={(e) => set({ siteId: e.target.value })}>
              {lookups.sites.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
          <Field label="Provider" id="pf-provider">
            <NativeSelect className="w-full" id="pf-provider" value={form.providerId} onChange={(e) => set({ providerId: e.target.value })}>
              <NativeSelectOption value="">Pick a provider</NativeSelectOption>
              {providers.map((p) => <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>)}
            </NativeSelect>
          </Field>
        </div>
        <Field label="Repeats" id="pf-repeat">
          <NativeSelect className="w-full" id="pf-repeat" value={form.repeat} onChange={(e) => set({ repeat: e.target.value as Form["repeat"] })}>
            <NativeSelectOption value="1">Every week</NativeSelectOption>
            <NativeSelectOption value="2">Every other week</NativeSelectOption>
            <NativeSelectOption value="3">Every 3 weeks</NativeSelectOption>
            <NativeSelectOption value="4">Every 4 weeks</NativeSelectOption>
            <NativeSelectOption value="monthly">Monthly, on certain weeks (2nd Tuesday, last Friday...)</NativeSelectOption>
          </NativeSelect>
        </Field>
        {monthly && (
          <div className="grid gap-inner">
            <span className="text-sm font-medium">Weeks of the month</span>
            <ToggleGroup aria-label="Weeks of the month" className="w-full sm:w-fit [&>button]:flex-1">
              {MONTH_WEEKS.map(([w, label]) => (
                <ToggleGroupItem key={w} pressed={form.monthWeeks.includes(w)} onClick={() => toggleMonthWeek(w)}>
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        )}
        <div className="grid gap-inner">
          <span className="text-sm font-medium">Days</span>
          <ToggleGroup aria-label="Days" className="w-full sm:w-fit [&>button]:flex-1">
            {WEEK_ORDER.map((d) => (
              <ToggleGroupItem key={d} pressed={form.weekdays.includes(d)} onClick={() => toggleDay(d)}>
                {WEEKDAY_SHORT[d]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        {nextOnes.length > 0 && (
          <p className="text-muted-foreground -mt-1 text-xs" aria-live="polite">
            {describeRepeat({ ...repeatFields(form), weekdays: form.weekdays })}. Next:{" "}
            {nextOnes.map((d) => formatDay(d, { weekday: "short", month: "short", day: "numeric" })).join(", ")}
            {form.repeat !== "1" && form.repeat !== "monthly" && " (weeks counted from the From date)"}
          </p>
        )}
        <div className="grid grid-cols-2 gap-stack">
          <Field label="Start" id="pf-start">
            <Input id="pf-start" type="time" required value={form.startTime} onChange={(e) => set({ startTime: e.target.value })} />
          </Field>
          <Field label="End" id="pf-end">
            <Input id="pf-end" type="time" required value={form.endTime} onChange={(e) => set({ endTime: e.target.value })} />
          </Field>
        </div>
        {form.endTime <= form.startTime && <p className="text-muted-foreground -mt-1 text-xs">Ends the next day (overnight shift).</p>}
        <Field label="Regular scribe" id="pf-scribe">
          <NativeSelect className="w-full" id="pf-scribe" value={form.scribeId} onChange={(e) => set({ scribeId: e.target.value })}>
            <NativeSelectOption value="">None: shifts start open</NativeSelectOption>
            <ScribeOptions scribes={lookups.scribes} siteId={form.siteId} currentId={editing?.scribeId ?? undefined} />
          </NativeSelect>
        </Field>
        <div className="grid grid-cols-2 gap-stack">
          <Field label="From" id="pf-from">
            <Input id="pf-from" type="date" required value={form.validFrom} onChange={(e) => set({ validFrom: e.target.value })} />
          </Field>
          <Field label="Until (optional)" id="pf-until">
            <Input id="pf-until" type="date" value={form.validUntil} min={form.validFrom} onChange={(e) => set({ validUntil: e.target.value })} />
          </Field>
        </div>
        <label className="flex items-start gap-stack text-sm">
          <Checkbox className="mt-0.5" checked={form.remote} onChange={(e) => { set({ remote: e.target.checked }); setPreview(null); }} />
          <span>
            Virtual (remote) shifts
            <span className="text-muted-foreground block text-xs">Worked from home. No travel time and no clock-in location check.</span>
          </span>
        </label>
        {preview && <PreviewList preview={preview} />}
        {error && <p className="text-destructive text-sm" role="alert">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          {preview ? (
            <Button type="submit" loading={save.isPending}>{editing ? "Save schedule" : "Create schedule"}</Button>
          ) : (
            <Button type="submit" loading={check.isPending}>Review changes</Button>
          )}
        </DialogFooter>
      </form>
    </Dialog>
  );
}

const CHANGE_LABEL = { add: "Add", move: "Move", remove: "Remove", reassign: "Reassign" } as const;

/** What saving will do to future shifts, before anything changes. */
function PreviewList({ preview }: { preview: PatternPreview }) {
  const tz = preview.timezone;
  const count = (c: keyof typeof CHANGE_LABEL) => preview.items.filter((i) => i.change === c).length;
  const t = (x?: { startsAt: string; endsAt: string; scribeName: string | null }) =>
    x ? `${formatTime(x.startsAt, tz)}–${formatTime(x.endsAt, tz)}${x.scribeName ? `, ${x.scribeName}` : ", open"}` : "";
  const parts = (["add", "move", "reassign", "remove"] as const).filter((c) => count(c)).map((c) => `${count(c)} ${CHANGE_LABEL[c].toLowerCase()}`);
  return (
    <div className="bg-muted/50 grid gap-stack rounded-control p-3 text-sm" aria-live="polite">
      <p className="font-medium">{parts.length ? `Saving will: ${parts.join(", ")}` : "Saving won't change any future shifts."}</p>
      {preview.items.length > 0 && (
        <ul className="max-h-48 divide-y overflow-auto rounded-control border bg-background text-xs">
          {preview.items.map((i, n) => (
            <li key={n} className="grid grid-cols-[5.5rem_4.5rem_1fr] gap-stack px-2 py-1">
              <span className="tabular-nums">{formatDay(i.date, { weekday: "short", month: "short", day: "numeric" })}</span>
              <span className={i.change === "remove" ? "text-destructive font-medium" : i.change === "add" ? "text-success font-medium" : "font-medium"}>{CHANGE_LABEL[i.change]}</span>
              <span className="text-muted-foreground">
                {i.before && i.after ? `${t(i.before)} → ${t(i.after)}` : t(i.after ?? i.before)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {preview.closedDays.length > 0 && (
        <p className="text-muted-foreground text-xs">Skipped for holidays or closures: {preview.closedDays.map((d) => formatDay(d, { month: "short", day: "numeric" })).join(", ")}.</p>
      )}
      {preview.keptExceptions > 0 && <p className="text-muted-foreground text-xs">{preview.keptExceptions} shifts you changed by hand keep their changes.</p>}
    </div>
  );
}
