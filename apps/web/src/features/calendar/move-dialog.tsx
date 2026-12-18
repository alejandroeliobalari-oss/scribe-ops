/**
 * Move or copy a shift to another day without dragging (ACC5, PHO10): from the shift's quick
 * actions menu (long-press or right-click). Keeps the Site-local times; a copy keeps the scribe.
 */
import { useEffect, useState } from "react";
import { snapshotOf, type ShiftPatch, type ShiftView, type UndoInput } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { useToast } from "@/components/toast";
import { patch, post } from "@/lib/api";
import { errorMessage, formatDay, formatRange, fromLocalFields, toLocalFields } from "./lib";

export type MoveDialogState = { mode: "move" | "copy"; shift: ShiftView } | null;

/** The fields of a new Shift copied from `s` onto `date`. */
export function copyBody(s: ShiftView, date: string): ShiftPatch {
  const f = toLocalFields(s, s.siteTimezone);
  return {
    siteId: s.siteId,
    providerId: s.providerId,
    scribeId: s.scribeId,
    ...fromLocalFields({ ...f, date }, s.siteTimezone),
    fillMode: s.fillMode,
    notes: s.notes,
    incentiveCents: s.incentiveCents,
    incentiveNote: s.incentiveNote,
    precharted: s.precharted,
    remote: s.remote,
    language: s.language,
    genderPreference: s.genderPreference,
  };
}

export function MoveDialog({ state, onClose, onDone }: { state: MoveDialogState; onClose: () => void; onDone: (message: string, undo: UndoInput) => void }) {
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => {
    if (state) {
      setDate(toLocalFields(state.shift, state.shift.siteTimezone).date);
      setError(null);
    }
  }, [state]);
  if (!state) return <Dialog open={false} onOpenChange={onClose} />;
  const s = state.shift;
  const copy = state.mode === "copy";
  const from = toLocalFields(s, s.siteTimezone).date;
  const submit = async () => {
    if (!date) return setError("Choose a date.");
    if (!copy && date === from) return onClose();
    setBusy(true);
    setError(null);
    try {
      const when = formatDay(date, { weekday: "short", month: "short", day: "numeric" });
      if (copy) {
        const r = await post<{ id: string }>("/api/shifts", copyBody(s, date));
        onDone(`${s.providerName}'s shift copied to ${when}`, { restore: [], removeIds: [r.id] });
      } else {
        await patch(`/api/shifts/${s.id}`, fromLocalFields({ ...toLocalFields(s, s.siteTimezone), date }, s.siteTimezone));
        onDone(`${s.providerName}'s shift moved to ${when}`, { restore: [snapshotOf(s)], removeIds: [] });
      }
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      toast(errorMessage(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="move-shift-title" className="sm:max-w-sm">
      <DialogHeader>
        <DialogTitle id="move-shift-title">{copy ? "Copy shift to…" : "Move shift to…"}</DialogTitle>
        <DialogDescription>
          {formatRange(s)} · {s.providerName} · {s.scribeName ?? "Open"}. Same times at {s.siteName}
          {copy ? ", same scribe." : "."}
        </DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label={copy ? "Copy to" : "Move to"}>
          <DateField required shortcuts value={date} onValueChange={setDate} />
        </Field>
        {error && (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {copy ? "Copy" : "Move"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
