/** Create or edit one Shift. Owned by workstream: Shift calendar and weekly patterns. */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BookmarkPlus, CalendarOff, ChevronRight, Repeat, Scissors, X } from "lucide-react";
import { CANCEL_REASON_LABELS, describeNotice, localDate, localTime, noticeOf, zonedTimeToUtc, type CancelReason } from "@scribe-ops/shared";
import { FILL_MODE_HINT, FILL_MODE_LABEL, GENDER_PREFERENCE_LABEL, snapshotOf, type CalendarLookups, type ShiftPatch, type ShiftPresetView, type ShiftView, type ShiftWarning, type UndoInput } from "@scribe-ops/shared";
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
import { DraftRestore } from "@/components/ui/draft-restore";
import { useFormDraft } from "@/lib/drafts";
import { DateField } from "@/components/ui/date-field";
import { Field as KitField } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { centsToDollars, dollarsToCents } from "@/features/shifts/perks";
import { useToast } from "@/components/toast";
import { del, patch, post } from "@/lib/api";
import { cancelledText, errorMessage, formatDay, fromLocalFields, lengthLabel, shortHm, toLocalFields, usualTimes } from "./lib";
import { ScribeOptions, StatusBadge } from "./parts";
import { orgZone } from "@/lib/org-zone";

export type ShiftDialogState =
  | { mode: "edit"; shift: ShiftView }
  | { mode: "create"; date: string; prefill?: { siteId?: string; providerId?: string; scribeId?: string } }
  | null;

/** The last provider, site and times used for a new shift (FRM11), per browser. */
const LAST_KEY = "roster.shift.lastUsed";
type LastUsed = { providerId?: string; siteId?: string; start?: string; end?: string };
const readLast = (): LastUsed => {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}") as LastUsed;
  } catch {
    return {};
  }
};
const writeLast = (v: LastUsed) => {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(v));
  } catch {
    /* private mode */
  }
};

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
  recent = [],
  defaults,
  onClose,
  onUndoable,
  onAddClosure,
}: {
  state: ShiftDialogState;
  lookups: CalendarLookups;
  /** Shifts on screen, for each Site's usual times (FRM14). */
  recent?: ShiftView[];
  /** The calendar's filters: a New shift starts from them (FRM11). */
  defaults?: { siteId?: string; providerId?: string };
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
  const [moreOpen, setMoreOpen] = useState(false);
  /** The "Cancel shift" step: why, and when the Provider told us (Provider cancellations). */
  const [cancelStep, setCancelStep] = useState<{ reason: CancelReason; date: string; time: string } | null>(null);

  useEffect(() => {
    setError(null);
    setConfirmDelete(false);
    setCancelStep(null);
    setSplitAt(null);
    setSplitScribe("");
    if (!state) return setForm(null);
    if (state.mode === "edit") {
      const s = state.shift;
      setMoreOpen(false);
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
      // FRM11: never a silent first-in-list provider. Start from what was asked for, the calendar's
      // filter or the last one used; otherwise empty, so the choice is made on purpose.
      const last = readLast();
      const pre = state.prefill ?? {};
      const known = (id: string | undefined, list: { id: string }[]) => (id && list.some((x) => x.id === id) ? id : undefined);
      const providerId = known(pre.providerId, lookups.providers) ?? known(defaults?.providerId, lookups.providers) ?? known(last.providerId, lookups.providers) ?? "";
      const provider = lookups.providers.find((p) => p.id === providerId);
      const fits = (id: string | undefined) => (id && (!provider || provider.siteIds.includes(id)) ? known(id, lookups.sites) : undefined);
      const siteId =
        fits(pre.siteId) ?? fits(defaults?.siteId) ?? (provider?.siteIds.length === 1 ? provider.siteIds[0] : undefined) ?? fits(last.siteId) ?? (lookups.sites.length === 1 ? lookups.sites[0]!.id : "");
      setMoreOpen(false);
      setForm({
        siteId,
        providerId,
        scribeId: known(pre.scribeId, lookups.scribes) ?? "",
        date: state.date,
        start: last.start ?? "08:00",
        end: last.end ?? "17:00",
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, lookups]);

  // EVE7: a half-filled New shift is kept on this device and offered back next time.
  const draft = useFormDraft<Form>("new-shift", form, { enabled: state?.mode === "create" });

  const tz = lookups.sites.find((s) => s.id === form?.siteId)?.timezone ?? orgZone();
  // FRM12: the pickers narrow each other. A provider limits Site to where they work; a site puts its
  // providers first (the rest stay reachable below, since a provider can start at a new site).
  const provider = lookups.providers.find((p) => p.id === form?.providerId);
  const providerSites = useMemo(
    () => lookups.sites.filter((s) => !provider || provider.siteIds.includes(s.id) || s.id === form?.siteId),
    [lookups, provider, form?.siteId],
  );
  const atSite = useMemo(() => lookups.providers.filter((p) => form?.siteId && p.siteIds.includes(form.siteId)), [lookups, form?.siteId]);
  const elsewhere = useMemo(() => lookups.providers.filter((p) => !form?.siteId || !p.siteIds.includes(form.siteId)), [lookups, form?.siteId]);
  const usual = useMemo(() => (form?.siteId ? usualTimes(recent, form.siteId) : []), [recent, form?.siteId]);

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
    onSuccess: (r, body) => {
      if (!shift && form) writeLast({ providerId: form.providerId, siteId: form.siteId, start: form.start, end: form.end });
      if (!shift) draft.clear();
      onDone(
        !shift ? "Shift added" : body.state === "cancelled" ? "Shift cancelled" : body.state === "active" ? "Shift restored" : "Shift saved",
        shift ? { restore: [snapshotOf(shift)], removeIds: [] } : { restore: [], removeIds: [r.id] },
      )();
    },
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
    if (!form.providerId || !form.siteId) return setError(!form.providerId ? "Choose a provider." : "Choose a site.");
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
  const providerPrefs = shift && shift.providerId === form.providerId ? { language: shift.providerLanguage, genderPreference: shift.providerGenderPreference } : null;
  // What's set under More options, so it isn't hidden by surprise.
  const moreSet = [
    !form.scribeId && form.fillMode === "first_claim" ? FILL_MODE_LABEL.first_claim : null,
    dollarsToCents(form.bonus) ? `$${form.bonus} bonus` : null,
    form.precharted ? "precharted" : null,
    form.remote ? "virtual" : null,
    form.language.trim() ? form.language.trim() : null,
    form.genderPreference ? "scribe preference" : null,
    form.notes.trim() ? "notes" : null,
  ].filter(Boolean) as string[];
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

      {!shift && draft.saved && (
        <DraftRestore
          what="new shift"
          onRestore={() => {
            const d = draft.restore();
            // Only ids still in the lists come back.
            const ok = (id: string, list: { id: string }[]) => (id && list.some((x) => x.id === id) ? id : "");
            setForm({ ...d, providerId: ok(d.providerId, lookups.providers), siteId: ok(d.siteId, lookups.sites), scribeId: ok(d.scribeId, lookups.scribes) });
          }}
          onDiscard={draft.discard}
        />
      )}

      <form
        className="grid gap-stack"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {/* FRM10: who, where and when first (six fields), the rest under More options. */}
        <div className="grid gap-stack sm:grid-cols-2">
          <Field label="Provider" id="sf-provider">
            <NativeSelect
              className="w-full"
              id="sf-provider"
              required
              value={form.providerId}
              onChange={(e) => {
                const providerId = e.target.value;
                const p = lookups.providers.find((x) => x.id === providerId);
                // FRM12: keep the site when the provider works there; else their only site, or none.
                const siteId = !p || p.siteIds.includes(form.siteId) ? form.siteId : p.siteIds.length === 1 ? p.siteIds[0]! : "";
                set({ providerId, siteId });
              }}
            >
              <NativeSelectOption value="">Choose a provider</NativeSelectOption>
              {form.siteId && atSite.length > 0 ? (
                <>
                  <NativeSelectOptGroup label="At this site">
                    {atSite.map((p) => (
                      <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>
                    ))}
                  </NativeSelectOptGroup>
                  {elsewhere.length > 0 && (
                    <NativeSelectOptGroup label="Other providers">
                      {elsewhere.map((p) => (
                        <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>
                      ))}
                    </NativeSelectOptGroup>
                  )}
                </>
              ) : (
                lookups.providers.map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>
                ))
              )}
            </NativeSelect>
          </Field>
          <Field label="Site" id="sf-site">
            <NativeSelect className="w-full" id="sf-site" required value={form.siteId} onChange={(e) => set({ siteId: e.target.value })}>
              {(!form.siteId || providerSites.length > 1) && <NativeSelectOption value="">{provider ? "Choose one of their sites" : "Choose a site"}</NativeSelectOption>}
              {providerSites.map((s) => (
                <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>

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
        {/* FRM14: the length as you set it, and the site's usual times one tap away. */}
        <div className="-mt-1 flex flex-wrap items-center gap-inner text-xs" role="group" aria-label="Shift times">
          <span className="text-muted-foreground tabular-nums" aria-live="polite">
            {lengthLabel(form.start, form.end)}
            {form.end <= form.start && ", ends the next day"}
          </span>
          {usual.map((u) => {
            const on = form.start === u.start && form.end === u.end;
            return (
              <button
                key={`${u.start}-${u.end}`}
                type="button"
                aria-pressed={on}
                aria-label={`Usual at this site: ${shortHm(u.start, u.end)}`}
                onClick={() => set({ start: u.start, end: u.end })}
                className={cn("rounded-pill border px-2.5 py-0.5 tabular-nums pointer-coarse:py-2", on ? "selected border-brand" : "hover:bg-accent")}
              >
                {shortHm(u.start, u.end)}
              </button>
            );
          })}
        </div>
        {!shift && <PresetPicker form={form} onPick={(p) => set(p)} />}

        <Field label="Scribe" id="sf-scribe">
          <NativeSelect className="w-full" id="sf-scribe" value={form.scribeId} onChange={(e) => set({ scribeId: e.target.value })}>
            <NativeSelectOption value="">No scribe (open shift)</NativeSelectOption>
            <ScribeOptions scribes={lookups.scribes} siteId={form.siteId || undefined} currentId={shift?.scribeId ?? undefined} />
          </NativeSelect>
          {form.scribeId && form.siteId && !lookups.scribes.find((s) => s.id === form.scribeId)?.siteIds.includes(form.siteId) && (
            <p className="text-warning-foreground text-xs">This scribe has no site training for this site.</p>
          )}
          {!cancelled && <WarningsFor form={form} tz={tz} shiftId={shift?.id} />}
          {cancelled && shift?.closureId && <p className="text-muted-foreground text-xs">Cancelled by a holiday or closure. Removing it there brings this shift back.</p>}
        </Field>

        <details className="group rounded-control border" open={moreOpen} onToggle={(e) => setMoreOpen((e.currentTarget as HTMLDetailsElement).open)}>
          <summary className="hover:bg-accent flex cursor-pointer list-none items-center gap-inner rounded-control px-3 py-2 text-sm font-medium pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
            More options
            {moreSet.length > 0 && <span className="text-muted-foreground min-w-0 truncate font-normal">· {moreSet.join(", ")}</span>}
          </summary>
          <div className="grid gap-stack border-t p-3">
            {!form.scribeId && (
              <Field label="Fill mode" id="sf-fill">
                <NativeSelect className="w-full" id="sf-fill" value={form.fillMode} onChange={(e) => set({ fillMode: e.target.value as Form["fillMode"] })}>
                  <NativeSelectOption value="request">{FILL_MODE_LABEL.request}: {FILL_MODE_HINT.request}</NativeSelectOption>
                  <NativeSelectOption value="first_claim">{FILL_MODE_LABEL.first_claim}: {FILL_MODE_HINT.first_claim}</NativeSelectOption>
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
                  placeholder={providerPrefs?.language ? `${providerPrefs.language} (provider)` : "None"}
                  value={form.language}
                  onChange={(e) => set({ language: e.target.value })}
                />
              </Field>
              <Field label="Scribe preference" id="sf-gender">
                <NativeSelect id="sf-gender" className="w-full" value={form.genderPreference} onChange={(e) => set({ genderPreference: e.target.value as Form["genderPreference"] })}>
                  <option value="">{providerPrefs?.genderPreference ? `Provider's: ${GENDER_PREFERENCE_LABEL[providerPrefs.genderPreference]}` : "No preference"}</option>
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
          </div>
        </details>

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

        {shift && cancelled && shift.cancelReason && shift.cancelReason !== "other" && !cancelStep && (
          <p className="text-muted-foreground text-sm">{cancelledText(shift)}</p>
        )}
        {shift && cancelStep && (
          <CancelStep
            shift={shift}
            step={cancelStep}
            onChange={setCancelStep}
            busy={busy}
            alreadyCancelled={cancelled}
            onCancel={() => setCancelStep(null)}
            onConfirm={() => {
              const noticeAt = cancelStep.reason === "provider_cancelled" ? zonedTimeToUtc(cancelStep.date, cancelStep.time, shift.siteTimezone) : null;
              submit(cancelled ? { cancelReason: cancelStep.reason, cancelNoticeAt: noticeAt } : { state: "cancelled", cancelReason: cancelStep.reason, cancelNoticeAt: noticeAt });
            }}
          />
        )}

        {error && <p className="text-destructive text-sm" role="alert">{error}</p>}

        <DialogFooter className="sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-stack">
            {shift && !cancelled && shift.scribeId && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => submit({ scribeId: null })}>
                Clear scribe
              </Button>
            )}
            {shift && !cancelStep && (
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setCancelStep(startCancelStep(shift))}>
                {cancelled ? "Change why…" : "Cancel shift…"}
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
          <Button type="submit" disabled={busy && !save.isPending} loading={save.isPending}>{shift ? "Save" : "Add shift"}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** Opens the cancel step: a Provider cancellation, told now, unless the Shift already records otherwise. */
function startCancelStep(shift: ShiftView): { reason: CancelReason; date: string; time: string } {
  const told = shift.cancelNoticeAt ?? new Date().toISOString();
  const reason: CancelReason = shift.cancelReason && shift.cancelReason !== "other" ? shift.cancelReason : shift.status === "cancelled" ? "other" : "provider_cancelled";
  return { reason, date: localDate(told, shift.siteTimezone), time: localTime(told, shift.siteTimezone) };
}

/** Why the Shift is cancelled and, when the Provider cancelled their clinic, when they told us. */
function CancelStep({
  shift,
  step,
  onChange,
  onConfirm,
  onCancel,
  busy,
  alreadyCancelled,
}: {
  shift: ShiftView;
  step: { reason: CancelReason; date: string; time: string };
  onChange: (s: { reason: CancelReason; date: string; time: string }) => void;
  onConfirm: () => void;
  onCancel: () => void;
  busy: boolean;
  alreadyCancelled: boolean;
}) {
  const provider = step.reason === "provider_cancelled";
  const notice = provider && step.date && step.time ? noticeOf(shift.startsAt, zonedTimeToUtc(step.date, step.time, shift.siteTimezone), shift.siteTimezone) : null;
  const reasons: CancelReason[] = ["provider_cancelled", "provider_out", "site_closed", "holiday", "other"];
  return (
    <div className="bg-muted/50 grid gap-stack rounded-control p-3" role="group" aria-label={alreadyCancelled ? "Why it was cancelled" : "Cancel shift"}>
      <p className="text-sm font-medium">{alreadyCancelled ? "Why was it cancelled?" : "Why is it cancelled?"}</p>
      <Field label="Reason" id="sf-cancel-reason">
        <NativeSelect id="sf-cancel-reason" className="w-full" value={step.reason} onChange={(e) => onChange({ ...step, reason: e.target.value as CancelReason })}>
          {reasons.map((r) => (
            <NativeSelectOption key={r} value={r}>{CANCEL_REASON_LABELS[r]}</NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      {provider && (
        <>
          <div className="flex flex-wrap items-end gap-stack">
            <Field label="Provider told us on" id="sf-notice-date">
              <Input id="sf-notice-date" type="date" className="w-40" value={step.date} onChange={(e) => onChange({ ...step, date: e.target.value })} />
            </Field>
            <Field label="At" id="sf-notice-time">
              <Input id="sf-notice-time" type="time" className="w-32" value={step.time} onChange={(e) => onChange({ ...step, time: e.target.value })} />
            </Field>
          </div>
          {notice && (
            <p className="text-sm" aria-live="polite">
              <Badge variant={notice.kind === "same_day" ? "late" : notice.kind === "prior_day" ? "attention" : "secondary"}>{describeNotice(notice)}</Badge>
            </p>
          )}
          <p className="text-muted-foreground text-xs">Counts in Reports, Provider cancellations. Times are the site's time zone.</p>
        </>
      )}
      {!alreadyCancelled && shift.scribeName && <p className="text-muted-foreground text-xs">{shift.scribeName} is told the shift is cancelled.</p>}
      <div className="flex flex-wrap gap-stack">
        <Button type="button" size="sm" variant={alreadyCancelled ? "default" : "destructive"} disabled={busy || (provider && !notice)} onClick={onConfirm}>
          {alreadyCancelled ? "Save reason" : "Cancel shift"}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {alreadyCancelled ? "Close" : "Keep shift"}
        </Button>
      </div>
    </div>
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
      toast("Preset saved.");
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
          <span key={p.id} className={on ? "border-primary bg-primary/10 text-link inline-flex items-center rounded-pill border text-xs" : "bg-card inline-flex items-center rounded-pill border text-xs"}>
            <button
              type="button"
              className="py-1 pr-1 pl-2.5"
              aria-pressed={on}
              onClick={() => onPick({ start: p.startTime, end: p.endTime, ...(p.siteId ? { siteId: p.siteId } : {}), ...(p.providerId ? { providerId: p.providerId } : {}) })}
            >
              {p.name} <span className="text-muted-foreground tabular-nums">{shortHm(p.startTime, p.endTime)}</span>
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
          <BookmarkPlus /> Save {shortHm(form.start, form.end)} as a preset
        </Button>
      )}
    </div>
  );
}
