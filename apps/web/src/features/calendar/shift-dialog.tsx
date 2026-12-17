/** Create or edit one Shift. Owned by workstream: Shift calendar and weekly patterns. */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Repeat } from "lucide-react";
import { GENDER_PREFERENCE_LABEL, type CalendarLookups, type ShiftPatch, type ShiftView, type ShiftWarning } from "@scribe-ops/shared";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { NoPatientInfo } from "@/components/no-patient-info";
import { ShiftComments } from "@/features/notifications/shift-comments";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
  /** Overrides of the Provider's; blank = the Provider's. */
  language: string;
  genderPreference: "" | "female" | "male";
}

export function ShiftDialog({ state, lookups, onClose }: { state: ShiftDialogState; lookups: CalendarLookups; onClose: () => void }) {
  const shift = state?.mode === "edit" ? state.shift : null;
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setError(null);
    setConfirmDelete(false);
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
  const onDone = (message: string) => () => {
    toast(message);
    onClose();
  };
  const onError = (e: unknown) => setError(errorMessage(e));
  const save = useMutation({
    mutationFn: async (body: ShiftPatch) =>
      shift ? patch(`/api/shifts/${shift.id}`, body) : post("/api/shifts", body),
    onSuccess: (_r, body) =>
      onDone(!shift ? "Shift added" : body.state === "cancelled" ? "Shift cancelled" : body.state === "active" ? "Shift restored" : "Shift saved")(),
    onError,
  });
  const remove = useMutation({ mutationFn: () => del(`/api/shifts/${shift!.id}`), onSuccess: onDone("Shift deleted"), onError });
  const busy = save.isPending || remove.isPending;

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
      language: form.language.trim() || null,
      genderPreference: form.genderPreference || null,
      ...extra,
    });
  };

  const cancelled = shift?.status === "cancelled";
  // The Provider's own preferences, shown as the default (known for the Shift being edited).
  const provider = shift && shift.providerId === form.providerId ? { language: shift.providerLanguage, genderPreference: shift.providerGenderPreference } : null;
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()} aria-labelledby="shift-dialog-title">
      <DialogHeader>
        <DialogTitle id="shift-dialog-title" className="flex items-center gap-2">
          {shift ? "Edit shift" : "New shift"}
          {shift && <StatusBadge status={shift.status} />}
        </DialogTitle>
        <DialogDescription>
          {shift ? `${shift.providerName} · ${formatDay(form.date, { weekday: "long", month: "long", day: "numeric" })}` : "A one-off shift, not from a regular schedule."}
        </DialogDescription>
      </DialogHeader>

      {shift?.patternId && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <Repeat className="size-3.5" />
          {shift.isException
            ? "Edited from its regular schedule. Schedule changes no longer touch it."
            : "From a regular schedule. Saving here makes this one shift an exception."}
        </p>
      )}

      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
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
        </Field>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Date" id="sf-date" className="col-span-2 sm:col-span-1">
            <Input id="sf-date" type="date" required value={form.date} onChange={(e) => set({ date: e.target.value })} />
          </Field>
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

        <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
          <Field label="Bonus ($)" id="sf-bonus">
            <Input id="sf-bonus" inputMode="decimal" placeholder="None" value={form.bonus} onChange={(e) => set({ bonus: e.target.value })} />
          </Field>
          <Field label="Bonus note (optional)" id="sf-bonus-note">
            <Input
              id="sf-bonus-note"
              maxLength={120}
              disabled={!dollarsToCents(form.bonus)}
              placeholder="e.g. per hour, or if picked up by Friday"
              value={form.bonusNote}
              onChange={(e) => set({ bonusNote: e.target.value })}
            />
          </Field>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox className="mt-0.5" checked={form.precharted} onChange={(e) => set({ precharted: e.target.checked })} />
          <span>
            Precharted
            <span className="text-muted-foreground block text-xs">Charts are prepared ahead. Scribes see this when picking up.</span>
          </span>
        </label>

        <div className="grid grid-cols-2 gap-3">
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

        <Field label="Notes" id="sf-notes">
          <NoPatientInfo />
          <Textarea id="sf-notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Only admins see these notes." />
        </Field>

        {shift && <ShiftComments shiftId={shift.id} />}

        {error && <p className="text-destructive text-sm" role="alert">{error}</p>}

        <DialogFooter className="sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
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
    <div className={className ? `grid gap-1.5 ${className}` : "grid gap-1.5"}>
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
    queryKey: liveKey("shift", "warnings", form.scribeId, form.siteId, times?.startsAt, times?.endsAt, shiftId),
    enabled: !!times,
    queryFn: () => {
      const p = new URLSearchParams({ scribeId: form.scribeId, siteId: form.siteId, startsAt: times!.startsAt, endsAt: times!.endsAt });
      if (shiftId) p.set("shiftId", shiftId);
      return get<ShiftWarning[]>(`/api/shifts/warnings?${p}`);
    },
    staleTime: 15_000,
  });
  return <ShiftWarnings warnings={q.data} className="pt-1" />;
}
