/**
 * Holidays, Site closures and Provider out of office (SCH4, SCH5). A dialog that lists
 * upcoming ones and adds new ones, showing how many Shifts each would cancel first.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CalendarOff, Trash2 } from "lucide-react";
import { CLOSURE_KIND_LABELS, describeClosure, localDate, localTime, zonedTimeToUtc, type CalendarLookups, type ClosureKind, type ClosureResult, type ClosureView } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useToast } from "@/components/toast";
import { useConfirm } from "@/components/confirm";
import { useCan } from "@/lib/auth";
import { del, post } from "@/lib/api";
import { errorMessage, formatDay, todayLocal } from "./lib";
import { useClosures, useRefreshShifts } from "./api";
import { Field } from "./shift-dialog";
import { orgZone } from "@/lib/org-zone";

const range = (c: Pick<ClosureView, "startDate" | "endDate">) =>
  c.startDate === c.endDate
    ? formatDay(c.startDate, { weekday: "short", month: "short", day: "numeric" })
    : `${formatDay(c.startDate, { month: "short", day: "numeric" })} – ${formatDay(c.endDate, { month: "short", day: "numeric", year: "numeric" })}`;

interface Form {
  kind: ClosureKind;
  name: string;
  startDate: string;
  endDate: string;
  siteId: string;
  providerId: string;
  affected: "cancel" | "keep";
  /** Provider out: the Provider cancelled their clinic (a Provider cancellation), told us at toldDate toldTime. */
  cancelledClinic: boolean;
  toldDate: string;
  toldTime: string;
}

export type ClosuresDialogState = { date?: string; providerId?: string; kind?: ClosureKind } | null;

export function ClosuresDialog({ state, lookups, onClose }: { state: ClosuresDialogState; lookups: CalendarLookups; onClose: () => void }) {
  const today = todayLocal();
  const list = useClosures();
  const senior = useCan("settings");
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = useRefreshShifts();
  const blank = (): Form => ({
    kind: state?.kind ?? (senior ? "holiday" : "provider_out"),
    name: "",
    startDate: state?.date ?? today,
    endDate: state?.date ?? today,
    siteId: "",
    providerId: state?.providerId ?? "",
    affected: "cancel",
    cancelledClinic: false,
    toldDate: localDate(new Date(), orgZone()),
    toldTime: localTime(new Date().toISOString(), orgZone()),
  });
  const [form, setForm] = useState<Form>(blank);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (state) {
      setForm(blank());
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const set = (p: Partial<Form>) => setForm((f) => ({ ...f, ...p }));
  const body = {
    kind: form.kind,
    name: form.name.trim() || (form.kind === "provider_out" ? (form.cancelledClinic ? "Clinic cancelled" : "Out of office") : form.kind === "site_closure" ? "Closed" : ""),
    startDate: form.startDate,
    endDate: form.endDate < form.startDate ? form.startDate : form.endDate,
    siteId: form.kind === "provider_out" ? null : form.siteId || null,
    providerId: form.kind === "provider_out" ? form.providerId || null : null,
    affected: form.affected,
    noticeAt: form.kind === "provider_out" && form.cancelledClinic && form.toldDate && form.toldTime ? zonedTimeToUtc(form.toldDate, form.toldTime, orgZone()) : null,
  };
  const ready = !!body.name && (form.kind !== "provider_out" || !!form.providerId) && (form.kind !== "site_closure" || !!form.siteId);
  const preview = useQuery({
    queryKey: ["shift", "closure-preview", body],
    enabled: !!state && ready,
    queryFn: () => post<{ shifts: number; assigned: number }>("/api/calendar/closures/preview", body),
  });
  const add = useMutation({
    mutationFn: () => post<ClosureResult>("/api/calendar/closures", body),
    onSuccess: (r) => {
      toast(r.cancelled ? `${describeClosure(r.closure)} added. ${r.cancelled} shifts cancelled.` : `${describeClosure(r.closure)} added.`);
      refresh();
      setForm(blank());
    },
    onError: (e) => setError(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => del(`/api/calendar/closures/${id}`),
    onSuccess: () => {
      toast("Closure removed. The shifts it cancelled are back.");
      refresh();
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });

  const upcoming = (list.data ?? []).filter((c) => c.endDate >= today);
  const n = preview.data?.shifts ?? 0;
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()} aria-labelledby="closures-title">
      <DialogHeader>
        <DialogTitle id="closures-title">Holidays and closures</DialogTitle>
        <DialogDescription>No shifts are made on these days. Regular schedules skip them, and shifts already there can be cancelled in one step.</DialogDescription>
      </DialogHeader>

      {upcoming.length > 0 && (
        <ul className="divide-y rounded-control border text-sm" aria-label="Upcoming holidays and closures">
          {upcoming.map((c) => (
            <li key={c.id} className="flex items-center gap-stack px-3 py-1.5">
              <CalendarOff className="text-muted-foreground size-4 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{describeClosure(c)}</span>
              <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{range(c)}</span>
              {(senior || c.kind === "provider_out") && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${describeClosure(c)}`}
                  onClick={async () => {
                    if (await confirm({ title: `Remove ${describeClosure(c)}?`, description: "Shifts it cancelled come back with their scribes, and regular schedules fill the days again.", confirmLabel: "Remove" })) remove.mutate(c.id);
                  }}
                >
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <form
        className="grid gap-stack"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          if (!ready) return setError(form.kind === "provider_out" ? "Choose the provider." : form.kind === "site_closure" ? "Choose the site." : "Give it a name.");
          add.mutate();
        }}
      >
        <p className="text-sm font-medium">Add a closure</p>
        <div className="grid gap-stack sm:grid-cols-2">
          <Field label="What" id="cl-kind">
            <NativeSelect id="cl-kind" className="w-full" value={form.kind} onChange={(e) => set({ kind: e.target.value as ClosureKind })}>
              {(senior ? (["holiday", "site_closure", "provider_out"] as const) : (["provider_out"] as const)).map((k) => (
                <NativeSelectOption key={k} value={k}>{CLOSURE_KIND_LABELS[k]}</NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {form.kind === "provider_out" ? (
            <Field label="Provider" id="cl-provider">
              <NativeSelect id="cl-provider" className="w-full" value={form.providerId} onChange={(e) => set({ providerId: e.target.value })}>
                <NativeSelectOption value="">Choose a provider</NativeSelectOption>
                {lookups.providers.map((p) => <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
          ) : (
            <Field label="Site" id="cl-site">
              <NativeSelect id="cl-site" className="w-full" value={form.siteId} onChange={(e) => set({ siteId: e.target.value })}>
                {form.kind === "holiday" ? <NativeSelectOption value="">Every site</NativeSelectOption> : <NativeSelectOption value="">Choose a site</NativeSelectOption>}
                {lookups.sites.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
              </NativeSelect>
            </Field>
          )}
        </div>
        <Field label={form.kind === "holiday" ? "Name" : "Reason (optional)"} id="cl-name">
          <Input
            id="cl-name"
            maxLength={80}
            value={form.name}
            placeholder={form.kind === "holiday" ? "e.g. Thanksgiving" : form.kind === "provider_out" ? "e.g. Vacation" : "e.g. Renovation"}
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>
        {form.kind === "provider_out" && (
          <div className="grid gap-stack">
            <label className="flex items-start gap-stack text-sm">
              <Checkbox className="mt-0.5" checked={form.cancelledClinic} onChange={(e) => set({ cancelledClinic: e.target.checked })} />
              <span>
                The provider cancelled their clinic
                <span className="text-muted-foreground block text-xs">Not a planned absence. Counts in Reports, Provider cancellations, with how much notice they gave.</span>
              </span>
            </label>
            {form.cancelledClinic && (
              <div className="grid grid-cols-2 gap-stack">
                <Field label="Provider told us on" id="cl-told-date">
                  <Input id="cl-told-date" type="date" required value={form.toldDate} onChange={(e) => set({ toldDate: e.target.value })} />
                </Field>
                <Field label="At" id="cl-told-time">
                  <Input id="cl-told-time" type="time" required value={form.toldTime} onChange={(e) => set({ toldTime: e.target.value })} />
                </Field>
              </div>
            )}
          </div>
        )}
        <div className="grid grid-cols-2 gap-stack">
          <Field label="First day" id="cl-start">
            <Input id="cl-start" type="date" required value={form.startDate} onChange={(e) => set({ startDate: e.target.value, endDate: form.endDate < e.target.value ? e.target.value : form.endDate })} />
          </Field>
          <Field label="Last day" id="cl-end">
            <Input id="cl-end" type="date" required min={form.startDate} value={form.endDate} onChange={(e) => set({ endDate: e.target.value })} />
          </Field>
        </div>
        {ready && preview.data && (
          <div className="bg-muted/50 grid gap-stack rounded-control px-3 py-2 text-sm" aria-live="polite">
            {n === 0 ? (
              <span className="text-muted-foreground">No shifts on these days yet.</span>
            ) : (
              <>
                <span>
                  <strong className="tabular-nums">{n}</strong> {n === 1 ? "shift is" : "shifts are"} already on these days
                  {preview.data.assigned ? `, ${preview.data.assigned} with a scribe` : ""}.
                </span>
                <label className="flex items-center gap-stack">
                  <input type="radio" name="cl-affected" checked={form.affected === "cancel"} onChange={() => set({ affected: "cancel" })} />
                  Cancel them and tell their scribes
                </label>
                <label className="flex items-center gap-stack">
                  <input type="radio" name="cl-affected" checked={form.affected === "keep"} onChange={() => set({ affected: "keep" })} />
                  Keep them; I'll sort them out
                </label>
              </>
            )}
          </div>
        )}
        {error && <p className="text-destructive text-sm" role="alert">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Done</Button>
          <Button type="submit" loading={add.isPending}>
            Add {form.kind === "provider_out" ? (form.cancelledClinic ? "cancellation" : "out of office") : form.kind === "site_closure" ? "closure" : "holiday"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
