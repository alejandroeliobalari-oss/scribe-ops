/** Copy a day or week (SCH3): build an irregular week once and paste it forward. */
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { addDays, type CopyResult } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useToast } from "@/components/toast";
import { post } from "@/lib/api";
import { errorMessage, formatDay } from "./lib";
import { useRefreshShifts } from "./api";
import { useUndo } from "./undo";
import { Field } from "./shift-dialog";

export type CopyDialogState = { mode: "week" | "day"; from: string; filters: { siteId?: string; providerId?: string }; filterLabel?: string } | null;

export function CopyDialog({ state, onClose }: { state: CopyDialogState; onClose: () => void }) {
  const [target, setTarget] = useState("");
  const [repeat, setRepeat] = useState("1");
  const [keepScribes, setKeepScribes] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const offerUndo = useUndo();
  const refresh = useRefreshShifts();
  useEffect(() => {
    if (!state) return;
    setTarget(addDays(state.from, 7));
    setRepeat("1");
    setKeepScribes(true);
    setError(null);
  }, [state]);
  const copy = useMutation({
    mutationFn: () =>
      post<CopyResult & { undo: { restore: []; removeIds: string[] } }>("/api/calendar/copy", {
        from: state!.from,
        to: state!.mode === "week" ? addDays(state!.from, 6) : state!.from,
        targetStart: target,
        repeat: Number(repeat),
        keepScribes,
        ...state!.filters,
      }),
    onSuccess: (r) => {
      const msg = `${r.created} ${r.created === 1 ? "shift" : "shifts"} copied${r.skipped ? `, ${r.skipped} skipped (already there or closed)` : ""}`;
      if (r.created) offerUndo(msg, r.undo);
      else toast(msg);
      refresh();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  if (!state) return <Dialog open={false} onOpenChange={onClose} />;
  const what = state.mode === "week" ? `the week of ${formatDay(state.from, { month: "short", day: "numeric" })}` : formatDay(state.from, { weekday: "long", month: "short", day: "numeric" });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} aria-labelledby="copy-title" className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle id="copy-title">Copy {state.mode}</DialogTitle>
        <DialogDescription>
          Copies every shift on {what}
          {state.filterLabel ? ` (${state.filterLabel})` : ""} as one-off shifts. Anything already there for the same provider is skipped.
        </DialogDescription>
      </DialogHeader>
      <form className="grid gap-stack" onSubmit={(e) => (e.preventDefault(), copy.mutate())}>
        <div className="grid grid-cols-2 gap-stack">
          <Field label={state.mode === "week" ? "Paste into the week of" : "Paste onto"} id="cp-target">
            <Input id="cp-target" type="date" required value={target} onChange={(e) => setTarget(e.target.value)} />
          </Field>
          <Field label="How many weeks" id="cp-repeat">
            <NativeSelect id="cp-repeat" className="w-full" value={repeat} onChange={(e) => setRepeat(e.target.value)}>
              {Array.from({ length: 8 }, (_, i) => String(i + 1)).map((n) => (
                <NativeSelectOption key={n} value={n}>{n === "1" ? "Once" : `${n}\u00a0weeks in a row`}</NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <label className="flex items-center gap-stack text-sm">
          <Checkbox checked={keepScribes} onChange={(e) => setKeepScribes(e.target.checked)} />
          Keep the same scribes (otherwise the copies are open shifts)
        </label>
        {error && <p className="text-destructive text-sm" role="alert">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={copy.isPending}>Copy</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
