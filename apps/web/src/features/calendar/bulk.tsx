/**
 * Bulk edit (SCH2): the bar shown while Shifts are selected on the calendar. Reassign, change
 * times, move to another Site, cancel or restore every selected Shift at once, with Undo.
 */
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Ban, Clock, MapPin, RotateCcw, UserRound, X } from "lucide-react";
import type { BulkEditInput, BulkEditResult, CalendarLookups } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useToast } from "@/components/toast";
import { post } from "@/lib/api";
import { errorMessage } from "./lib";
import { useRefreshShifts } from "./api";
import { useUndo } from "./undo";

type Panel = null | "assign" | "times" | "site";

export function BulkBar({
  ids,
  lookups,
  onClear,
  onSelectAll,
  onSelectOpen,
}: {
  ids: string[];
  lookups: CalendarLookups;
  onClear: () => void;
  onSelectAll: () => void;
  onSelectOpen: () => void;
}) {
  const [panel, setPanel] = useState<Panel>(null);
  const [scribeId, setScribeId] = useState("");
  const [start, setStart] = useState("08:00");
  const [end, setEnd] = useState("17:00");
  const [siteId, setSiteId] = useState(lookups.sites[0]?.id ?? "");
  const toast = useToast();
  const offerUndo = useUndo();
  const refresh = useRefreshShifts();
  const run = useMutation({
    mutationFn: (action: BulkEditInput["action"]) => post<BulkEditResult>("/api/calendar/bulk", { shiftIds: ids, action }),
    onSuccess: (r, action) => {
      const what = { assign: "reassigned", cancel: "cancelled", restore: "restored", times: "retimed", move_site: "moved" }[action.type];
      const msg = `${r.changed} ${r.changed === 1 ? "shift" : "shifts"} ${what}${r.skipped ? ` (${r.skipped} unchanged)` : ""}`;
      offerUndo(msg, r.undo);
      if (!r.changed) toast(msg);
      setPanel(null);
      refresh();
      onClear();
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const n = ids.length;
  return (
    // CLV13: a bar pinned to the bottom of the screen with the count and the actions.
    <div className="bg-popover sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-tabbar grid gap-stack rounded-card border p-2 shadow-modal md:bottom-4" role="region" aria-label="Selected shifts">
      <div className="flex flex-wrap items-center gap-inner">
        <span className="px-1 text-sm font-medium tabular-nums" aria-live="polite">
          {n} selected
          {n === 0 && <span className="text-muted-foreground font-normal"> · Tap shifts to select them (shift-click selects a range)</span>}
        </span>
        <Button variant="ghost" size="sm" onClick={onSelectAll}>All in view</Button>
        <Button variant="ghost" size="sm" onClick={onSelectOpen}>Open only</Button>
        <span className="bg-border mx-1 hidden h-5 w-px sm:block" />
        <Button variant={panel === "assign" ? "secondary" : "outline"} size="sm" disabled={!n} onClick={() => setPanel(panel === "assign" ? null : "assign")}>
          <UserRound /> Reassign
        </Button>
        <Button variant={panel === "times" ? "secondary" : "outline"} size="sm" disabled={!n} onClick={() => setPanel(panel === "times" ? null : "times")}>
          <Clock /> Change times
        </Button>
        <Button variant={panel === "site" ? "secondary" : "outline"} size="sm" disabled={!n} onClick={() => setPanel(panel === "site" ? null : "site")}>
          <MapPin /> Move site
        </Button>
        <Button variant="outline" size="sm" disabled={!n || run.isPending} onClick={() => run.mutate({ type: "cancel" })}>
          <Ban /> Cancel
        </Button>
        <Button variant="outline" size="sm" disabled={!n || run.isPending} onClick={() => run.mutate({ type: "restore" })}>
          <RotateCcw /> Restore
        </Button>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={onClear}>
          <X /> Done
        </Button>
      </div>
      {panel === "assign" && (
        <form className="flex flex-wrap items-center gap-stack" onSubmit={(e) => (e.preventDefault(), run.mutate({ type: "assign", scribeId: scribeId || null }))}>
          <NativeSelect aria-label="Scribe" value={scribeId} onChange={(e) => setScribeId(e.target.value)} className="min-w-56">
            <NativeSelectOption value="">No scribe (open the shifts)</NativeSelectOption>
            {lookups.scribes.filter((s) => s.active).map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
          </NativeSelect>
          <Button type="submit" size="sm" loading={run.isPending}>Reassign {n}</Button>
        </form>
      )}
      {panel === "times" && (
        <form className="flex flex-wrap items-center gap-stack" onSubmit={(e) => (e.preventDefault(), run.mutate({ type: "times", startTime: start, endTime: end }))}>
          <Input aria-label="Start" type="time" required value={start} onChange={(e) => setStart(e.target.value)} className="w-32" />
          <span className="text-muted-foreground text-sm">to</span>
          <Input aria-label="End" type="time" required value={end} onChange={(e) => setEnd(e.target.value)} className="w-32" />
          <Button type="submit" size="sm" loading={run.isPending}>Set times on {n}</Button>
          <span className="text-muted-foreground text-xs">Each shift keeps its date, in its site's time zone.</span>
        </form>
      )}
      {panel === "site" && (
        <form className="flex flex-wrap items-center gap-stack" onSubmit={(e) => (e.preventDefault(), run.mutate({ type: "move_site", siteId }))}>
          <NativeSelect aria-label="Site" value={siteId} onChange={(e) => setSiteId(e.target.value)} className="min-w-56">
            {lookups.sites.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
          </NativeSelect>
          <Button type="submit" size="sm" loading={run.isPending}>Move {n}</Button>
        </form>
      )}
    </div>
  );
}
