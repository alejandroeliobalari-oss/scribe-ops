/** Create or edit one Shift. Owned by workstream: Shift calendar and weekly patterns. */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BookmarkPlus, CalendarOff, Repeat, Scissors, X } from "lucide-react";
import { GENDER_PREFERENCE_LABEL, snapshotOf, type CalendarLookups, type ShiftPatch, type ShiftPresetView, type ShiftView, type ShiftWarning, type UndoInput } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { usePresets } from "./api";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { NoPatientInfo } from "@/components/no-patient-info";
import { ShiftComments } from "@/features/notifications/shift-comments";
import { ExplainShift } from "@/features/manager-ai/explain-shift";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DateField } from "@/components/ui/date-field";
import { Field as KitField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { centsToDollars, dollarsToCents } from "@/features/shifts/perks";
import { useToast } from "@/components/toast";
import { del, patch, post } from "@/lib/api";
import { errorMessage, formatDay, fromLocalFields, toLocalFields } from "./lib";
import { ScribeOptions, StatusBadge } from "./parts";

export type ShiftDialogState = { mode: "edit"; shift: ShiftView } | { mode: "create"; date: string } | null;

interface Form {
  siteId: string;
  providerId: string;
  scribeId: string;
  date: string;
  start: string;
  end: string;
  fillMode: "request" | "first_claim";
  notes: string;
  /** Shift Incentive in dollars, as typed. */
  bonus: string;
  bonusNote: string;
  precharted: boolean;
  /** Virtual (remote) Shift (SCH6). */
  remote: boolean;
  /** Overrides of the Provider's; blank = the Provider's. */
  language: string;
  genderPreference: "" | "female" | "male";
}

export function ShiftDialog({
  state,
  lookups,
  onClose,
  onUndoable,
  onAddClosure,
}: {
  state: ShiftDialogState;
  lookups: CalendarLookups;
  onClose: () => void;
  /** Offers Undo after a save (SCH13). */
  onUndoable?: (message: string, undo: UndoInput) => void;
  /** Opens "Provider out of office" for this Shift's Provider and day (SCH5). */
  onAddClosure?: (s: ShiftView) => void;
}) {
  const shift = state?.mode === "edit" ? state.shift : null;
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setError(null);
    setConfirmDelete(false);
    setSplitAt(null);
    setSplitScribe("");
    if (!state) return setForm(null);
    if (state.mode === "edit") {
      const s = state.shift;
      setForm({
        siteId: s.siteId,
        providerId: s.providerId,
        scribeId: s.scribeId ?? "",
        ...toLocalFields(s, s.siteTimezone),
        fillMode: s.fillMode,
        notes: s.notes ?? "",
        bonus: centsToDollars(s.incentiveCents),
        bonusNote: s.incentiveNote ?? "",
        precharted: s.precharted,
        remote: s.remote,
        language: s.language ?? "",
        genderPreference: s.genderPreference ?? "",
      });
    } else {
      const site = lookups.sites[0];
      setForm({
        siteId: site?.id ?? "",
        providerId: lookups.providers.find((p) => site && p.siteIds.includes(site.id))?.id ?? "",
        scribeId: "",
        date: state.date,
        start: "08:00",
        end: "17:00",
        fillMode: "request",
        notes: "",
        bonus: "",
        bonusNote: "",
        precharted: false,
        remote: false,
        language: "",
        genderPreference: "",
      });
    }
  }, [state, lookups]);

  const tz = lookups.sites.find((s) => s.id === form?.siteId)?.timezone ?? "America/New_York";
  const siteProviders = useMemo(
    () => lookups.providers.filter((p) => !form?.siteId || p.siteIds.includes(form.siteId) || p.id === form?.providerId),
    [lookups, form?.siteId, form?.providerId],
  );

  const toast = useToast();
  const onDone = (message: string, undo?: UndoInput) => () => {
    if (undo && onUndoable) onUndoable(message, undo);
    else toast(message);
    onClose();
  };
  const onError = (e: unknown) => setError(errorMessage(e));
  const save = useMutation({
    mutationFn: async (body: ShiftPatch) =>
      shift ? patch<{ id: string }>(`/api/shifts/${shift.id}`, body) : post<{ id: string }>("/api/shifts", body),
    onSuccess: (r, body) =>
      onDone(
        !shift ? "Shift added" : body.state === "cancelled" ? "Shift cancelled" : body.state === "active" ? "Shift restored" : "Shift saved",
        shift ? { restore: [snapshotOf(shift)], removeIds: [] } : { restore: [], removeIds: [r.id] },
      )(),
    onError,
  });
  const [splitAt, setSplitAt] = useState<string | null>(null);
  const [splitScribe, setSplitScribe] = useState("");
  const split = useMutation({
    mutationFn: () => post<{ secondId: string; undo: UndoInput }>(`/api/calendar/shifts/${shift!.id}/split`, { at: splitAt, secondScribeId: splitScribe || null }),
    onSuccess: (r) => onDone(`Shift split at ${splitAt}`, r.undo)(),
    onError,
  });
  const remove = useMutation({ mutationFn: () => del(`/api/shifts/${shift!.id}`), onSuccess: onDone("Shift deleted"), onError });
  const busy = save.isPending || remove.isPending || split.isPending;

  if (!form) return <Dialog open={false} onOpenChange={onClose} />;
  const set = (p: Partial<Form>) => setForm({ ...form, ...p });

  const submit = (extra: ShiftPatch = {}) => {
    setError(null);
    if (!form.providerId || !form.siteId) return setError("Pick a site and a provider.");
    save.mutate({
      siteId: form.siteId,
      providerId: form.providerId,
      scribeId: form.scribeId || null,
      ...fromLocalFields(form, tz),
      fillMode: form.fillMode,
      notes: form.notes.trim() || null,
      incentiveCents: dollarsToCents(form.bonus),
      incentiveNote: dollarsToCents(form.bonus) ? form.bonusNote.trim() || null : null,
      precharted: form.precharted,
      remote: form.remote,
      language: form.language.trim() || null,
      genderPreference: form.genderPreference || null,
      ...extra,
    });
  };

  const cancelled = shift?.status === "cancelled";
  // The Provider's own preferences, shown as the default (known for the Shift being edited).
  const provider = shift && shift.providerId === form.providerId ? { language: shift.providerLanguage, genderPreference: shift.providerGenderPreference } : null;
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()} aria-labelledby="shift-dialog-title" fullScreenOnPhone>
      <DialogHeader>
        <DialogTitle id="shift-dialog-title" className="flex items-center gap-stack">
          {shift ? "Edit shift" : "New shift"}
          {shift && <StatusBadge status={shift.status} />}
          {shift?.draft && <Badge variant="draft">Draft</Badge>}
        </DialogTitle>
        <DialogDescription>
          {shift ? `${shift.providerName} · ${formatDay(form.date, { weekday: "long", month: "long", day: "numeric" })}` : "A one-off shift, not from a regular schedule."}
        </DialogDescription>
      </DialogHeader>

      {shift?.patternId && (
        <p className="text-muted-foreground flex items-center gap-inner text-xs">
          <Repeat className="size-3.5" />
          {shift.isException
            ? "Edited from its regular schedule. Schedule changes no longer touch it."
            : "From a regular schedule. Saving here makes this one shift an exception."}
        </p>
      )}

      <form
        className="grid gap-stack"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {!shift && <PresetPicker form={form} onPick={(p) => set(p)} />}
        <div className="grid gap-stack sm:grid-cols-2">
          <Field label="Site" id="sf-site">
            <NativeSelect className="w-full" id="sf-site" value={form.siteId} onChange={(e) => set({ siteId: e.target.value })}>
              {lookups.sites.map((s) => (
                <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Provider" id="sf-provider">
            <NativeSelect className="w-full" id="sf-provider" value={form.providerId} onChange={(e) => set({ providerId: e.target.value })}>
              <NativeSelectOption value="">Pick a provider</NativeSelectOption>
              {siteProviders.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>

        <Field label="Scribe" id="sf-scribe">
          <NativeSelect className="w-full" id="sf-scribe" value={form.scribeId} onChange={(e) => set({ scribeId: e.target.value })}>
            <NativeSelectOption value="">No scribe (open shift)</NativeSelectOption>
            <ScribeOptions scribes={lookups.scribes} siteId={form.siteId} currentId={shift?.scribeId ?? undefined} />
          </NativeSelect>
          {form.scribeId && !lookups.scribes.find((s) => s.id === form.scribeId)?.siteIds.includes(form.siteId) && (
            <p className="text-warning-foreground text-xs">This scribe has no Site Training for this site.</p>
          )}
          {!cancelled && <WarningsFor form={form} tz={tz} shiftId={shift?.id} />}
          {cancelled && shift?.closureId && <p className="text-muted-foreground text-xs">Cancelled by a holiday or closure. Removing it there brings this shift back.</p>}
        </Field>

        <div className="grid grid-cols-2 gap-stack sm:grid-cols-3">
          <KitField label="Date" id="sf-date" className="col-span-2 sm:col-span-1">
            <DateField required shortcuts={!shift} value={form.date} onValueChange={(date) => set({ date })} />
          </KitField>
          <Field label="Start" id="sf-start">
            <Input id="sf-start" type="time" required value={form.start} onChange={(e) => set({ start: e.target.value })} />
          </Field>
          <Field label="End" id="sf-end">
            <Input id="sf-end" type="time" required value={form.end} onChange={(e) => set({ end: e.target.value })} />
          </Field>
        </div>
        {form.end <= form.start && <p className="text-muted-foreground -mt-1 text-xs">Ends the next day (overnight shift).</p>}

        {!form.scribeId && (
          <Field label="Fill mode" id="sf-fill">
            <NativeSelect className="w-full" id="sf-fill" value={form.fillMode} onChange={(e) => set({ fillMode: e.target.value as Form["fillMode"] })}>
              <NativeSelectOption value="request">Request: scribes ask, you pick</NativeSelectOption>
              <NativeSelectOption value="first_claim">First Claim: first scribe to claim gets it</NativeSelectOption>
            </NativeSelect>
          </Field>
        )}

        <div className="grid gap-stack sm:grid-cols-[8rem_1fr]">
          <Field label="Bonus ($)" id="sf-bonus">
            <Input id="sf-bonus" inputMode="decimal" placeholder="None" value={form.bonus} onChange={(e) => set({ bonus: e.target.value })} />
          </Field>
          <KitField label="Bonus note" optional id="sf-bonus-note" hint="Example: per hour, or if picked up by Friday.">
            <Input maxLength={120} disabled={!dollarsToCents(form.bonus)} value={form.bonusNote} onChange={(e) => set({ bonusNote: e.target.value })} />
          </KitField>
        </div>
        <label className="flex items-start gap-stack text-sm">
          <Checkbox className="mt-0.5" checked={form.precharted} onChange={(e) => set({ precharted: e.target.checked })} />
          <span>
            Precharted
            <span className="text-muted-foreground block text-xs">Charts are prepared ahead. Scribes see this when picking up.</span>
          </span>
        </label>
        <label className="flex items-start gap-stack text-sm">
          <Checkbox className="mt-0.5" checked={form.remote} onChange={(e) => set({ remote: e.target.checked })} />
          <span>
            Virtual (remote) shift
            <span className="text-muted-foreground block text-xs">Worked from home for this provider. No travel time between sites and no clock-in location check.</span>
          </span>
        </label>

        <div className="grid grid-cols-2 gap-stack">
          <Field label="Language needed" id="sf-lang">
            <Input
              id="sf-lang"
              maxLength={40}
              placeholder={provider?.language ? `${provider.language} (provider)` : "None"}
              value={form.language}
              onChange={(e) => set({ language: e.target.value })}
            />
          </Field>
          <Field label="Scribe preference" id="sf-gender">
            <NativeSelect id="sf-gender" className="w-full" value={form.genderPreference} onChange={(e) => set({ genderPreference: e.target.value as Form["genderPreference"] })}>
              <option value="">{provider?.genderPreference ? `Provider's: ${GENDER_PREFERENCE_LABEL[provider.genderPreference]}` : "No preference"}</option>
              <option value="female">Prefers a female scribe</option>
              <option value="male">Prefers a male scribe</option>
            </NativeSelect>
          </Field>
        </div>
        <p className="text-muted-foreground -mt-1 text-xs">Information for scribes only. Blank uses the provider's setting.</p>

        <NoPatientInfo value={form.notes} />
        <KitField label="Notes" optional id="sf-notes" hint="Only admins see these notes.">
          <Textarea value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
        </KitField>

        {shift && !cancelled && splitAt !== null && (
          <div className="bg-muted/50 grid gap-stack rounded-control p-3" role="group" aria-label="Split shift">
            <p className="text-sm font-medium">Split into two shifts</p>
            <p className="text-muted-foreground text-xs">The first part keeps {shift.scribeName ?? "no scribe"}; the second is a new shift for the same provider.</p>
            <div className="flex flex-wrap items-end gap-stack">
              <Field label="Split at" id="sf-split-at">
                <Input id="sf-split-at" type="time" className="w-32" value={splitAt} onChange={(e) => setSplitAt(e.target.value)} />
              </Field>
              <Field label="Second part's scribe" id="sf-split-scribe" className="min-w-52 flex-1">
                <NativeSelect id="sf-split-scribe" className="w-full" value={splitScribe} onChange={(e) => setSplitScribe(e.target.value)}>
                  <NativeSelectOption value="">No scribe (open shift)</NativeSelectOption>
                  <ScribeOptions scribes={lookups.scribes} siteId={form.siteId} />
                </NativeSelect>
              </Field>
              <Button type="button" size="sm" loading={split.isPending} disabled={busy && !split.isPending} onClick={() => split.mutate()}>
                Split
              </Button>
            </div>
          </div>
        )}
        {shift && <ShiftComments shiftId={shift.id} />}
        {shift && <ExplainShift shiftId={shift.id} />}

        {error && <p className="text-destructive text-sm" role="alert">{error}</p>}

        <DialogFooter className="sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-stack">
            {shift && !cancelled && shift.scribeId && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => submit({ scribeId: null })}>
                Clear scribe
              </Button>
            )}
            {shift && !cancelled && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => submit({ state: "cancelled" })}>
                Cancel shift
              </Button>
            )}
            {shift && !cancelled && splitAt === null && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setSplitAt(midpoint(form.start, form.end))}>
                <Scissors /> Split
              </Button>
            )}
            {shift && onAddClosure && (
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => onAddClosure(shift)} title="Cancel this provider's shifts while they're away">
                <CalendarOff /> Provider out…
              </Button>
            )}
            {shift && cancelled && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => submit({ state: "active" })}>
                Restore shift
              </Button>
            )}
            {shift && !shift.patternId && (
              <Button
                type="button"
                variant={confirmDelete ? "destructive" : "ghost"}
                size="sm"
                disabled={busy && !remove.isPending}
                loading={remove.isPending}
                onBlur={() => setConfirmDelete(false)}
                onClick={() => (confirmDelete ? remove.mutate() : setConfirmDelete(true))}
                className={confirmDelete ? undefined : "text-destructive hover:text-destructive"}
              >
                {confirmDelete ? "Delete this shift" : "Delete"}
              </Button>
            )}
          </div>
          <Button type="submit" disabled={busy && !save.isPending} loading={save.isPending}>{shift ? "Save changes" : "Add shift"}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

export function Field({ label, id, children, className }: { label: string; id: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className ? `grid gap-inner ${className}` : "grid gap-inner"}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}


/** Conflicts, time off and overtime for the chosen Scribe, as the form changes. */
function WarningsFor({ form, tz, shiftId }: { form: Form; tz: string; shiftId?: string }) {
  const ready = !!(form.scribeId && form.siteId && form.date && form.start && form.end);
  const times = ready ? fromLocalFields(form, tz) : null;
  const q = useQuery({
    queryKey: liveKey("shift", "warnings", form.scribeId, form.siteId, form.providerId, times?.startsAt, times?.endsAt, shiftId, form.remote),
    enabled: !!times,
    queryFn: () => {
      const p = new URLSearchParams({ scribeId: form.scribeId, siteId: form.siteId, startsAt: times!.startsAt, endsAt: times!.endsAt });
      if (shiftId) p.set("shiftId", shiftId);
      if (form.providerId) p.set("providerId", form.providerId);
      if (form.remote) p.set("remote", "1");
      return get<ShiftWarning[]>(`/api/shifts/warnings?${p}`);
    },
    staleTime: 15_000,
  });
  return <ShiftWarnings warnings={q.data} className="pt-1" />;
}

/** Halfway between two HH:MM times (same day), rounded to the half hour, for the split default. */
function midpoint(start: string, end: string): string {
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  let a = m(start);
  let b = m(end);
  if (b <= a) b += 24 * 60;
  const mid = (Math.round((a + b) / 2 / 30) * 30) % (24 * 60);
  a = mid;
  return `${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

/** Shift Presets (SCH16): common odd shifts in one tap, and saving the current times as one. */
function PresetPicker({ form, onPick }: { form: Form; onPick: (p: Partial<Form>) => void }) {
  const presets = usePresets();
  const toast = useToast();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const add = useMutation({
    mutationFn: () => post<ShiftPresetView>("/api/calendar/presets", { name: name.trim(), startTime: form.start, endTime: form.end }),
    onSuccess: () => {
      setNaming(false);
      setName("");
      toast("Preset saved");
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const remove = useMutation({ mutationFn: (id: string) => del(`/api/calendar/presets/${id}`) });
  const list = presets.data ?? [];
  return (
    <div className="flex flex-wrap items-center gap-inner" role="group" aria-label="Shift presets">
      {list.map((p) => {
        const on = form.start === p.startTime && form.end === p.endTime;
        return (
          <span key={p.id} className={on ? "border-primary bg-primary/10 text-primary inline-flex items-center rounded-pill border text-xs" : "bg-card inline-flex items-center rounded-pill border text-xs"}>
            <button
              type="button"
              className="py-1 pr-1 pl-2.5"
              aria-pressed={on}
              onClick={() => onPick({ start: p.startTime, end: p.endTime, ...(p.siteId ? { siteId: p.siteId } : {}), ...(p.providerId ? { providerId: p.providerId } : {}) })}
            >
              {p.name} <span className="text-muted-foreground tabular-nums">{p.startTime}–{p.endTime}</span>
            </button>
            <button type="button" className="hover:bg-accent mr-0.5 inline-flex size-5 items-center justify-center rounded-pill" aria-label={`Delete preset ${p.name}`} onClick={() => remove.mutate(p.id)}>
              <X className="size-3" />
            </button>
          </span>
        );
      })}
      {naming ? (
        <span className="inline-flex items-center gap-inner">
          <Input
            aria-label="Preset name"
            autoFocus
            maxLength={40}
            className="h-7 w-40 text-xs"
            placeholder="e.g. Half day AM"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (name.trim()) add.mutate();
              }
            }}
          />
          <Button type="button" size="sm" className="h-7" loading={add.isPending} disabled={!name.trim()} onClick={() => add.mutate()}>Save</Button>
          <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setNaming(false)}>Cancel</Button>
        </span>
      ) : (
        <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setNaming(true)}>
          <BookmarkPlus /> Save {form.start}–{form.end} as a preset
        </Button>
      )}
    </div>
  );
}
