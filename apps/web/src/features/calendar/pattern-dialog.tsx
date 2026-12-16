/** Create or edit a Weekly Pattern. Owned by workstream: Shift calendar and weekly patterns. */
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { GENERATION_WEEKS, WEEKDAY_SHORT, type CalendarLookups, type GenerateResult, type WeeklyPatternView } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { patch, post } from "@/lib/api";
import { errorMessage, todayLocal } from "./lib";
import { ScribeOptions } from "./parts";
import { Field } from "./shift-dialog";

export type PatternDialogState = { mode: "edit"; pattern: WeeklyPatternView } | { mode: "create" } | null;

interface Form {
  siteId: string;
  providerId: string;
  scribeId: string;
  weekdays: number[];
  startTime: string;
  endTime: string;
  validFrom: string;
  validUntil: string;
}

/** Monday-first order for the weekday picker. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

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
  const editing = state?.mode === "edit" ? state.pattern : null;

  useEffect(() => {
    setError(null);
    if (!state) return setForm(null);
    if (state.mode === "edit") {
      const p = state.pattern;
      setForm({ ...p, scribeId: p.scribeId ?? "", validUntil: p.validUntil ?? "" });
    } else {
      const site = lookups.sites[0];
      setForm({
        siteId: site?.id ?? "",
        providerId: lookups.providers.find((p) => site && p.siteIds.includes(site.id))?.id ?? "",
        scribeId: "",
        weekdays: [1, 2, 3, 4, 5],
        startTime: "08:00",
        endTime: "17:00",
        validFrom: todayLocal(),
        validUntil: "",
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

  if (!form) return <Dialog open={false} onOpenChange={onClose} />;
  const set = (p: Partial<Form>) => setForm({ ...form, ...p });
  const providers = lookups.providers.filter((p) => p.siteIds.includes(form.siteId) || p.id === form.providerId);
  const toggleDay = (d: number) =>
    set({ weekdays: form.weekdays.includes(d) ? form.weekdays.filter((x) => x !== d) : [...form.weekdays, d] });

  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()} aria-labelledby="pattern-dialog-title">
      <DialogHeader>
        <DialogTitle id="pattern-dialog-title">{editing ? "Edit weekly pattern" : "New weekly pattern"}</DialogTitle>
        <DialogDescription>
          Shifts are created {GENERATION_WEEKS} weeks ahead. Changes reach future shifts you haven't edited by hand.
        </DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          if (!form.providerId) return setError("Pick a provider.");
          if (!form.weekdays.length) return setError("Pick at least one day.");
          save.mutate({
            siteId: form.siteId,
            providerId: form.providerId,
            scribeId: form.scribeId || null,
            weekdays: [...form.weekdays].sort(),
            startTime: form.startTime,
            endTime: form.endTime,
            validFrom: form.validFrom,
            validUntil: form.validUntil || null,
          });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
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
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">Days</span>
          <ToggleGroup aria-label="Days" className="w-full sm:w-fit [&>button]:flex-1">
            {WEEK_ORDER.map((d) => (
              <ToggleGroupItem key={d} pressed={form.weekdays.includes(d)} onClick={() => toggleDay(d)}>
                {WEEKDAY_SHORT[d]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="grid grid-cols-2 gap-3">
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
        <div className="grid grid-cols-2 gap-3">
          <Field label="From" id="pf-from">
            <Input id="pf-from" type="date" required value={form.validFrom} onChange={(e) => set({ validFrom: e.target.value })} />
          </Field>
          <Field label="Until (optional)" id="pf-until">
            <Input id="pf-until" type="date" value={form.validUntil} min={form.validFrom} onChange={(e) => set({ validUntil: e.target.value })} />
          </Field>
        </div>
        {error && <p className="text-destructive text-sm" role="alert">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={save.isPending}>{editing ? "Save pattern" : "Create pattern"}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
