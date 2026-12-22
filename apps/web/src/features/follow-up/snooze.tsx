/**
 * Snooze Tasks, approvals and change requests (EVE9, docs/adr/0044). Mirrors the chat snooze
 * dialog: quick choices, or pick a time. Snoozing hides the item from your own lists and counts
 * until then; a notification brings it back. Nobody else's lists change.
 */
import { useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlarmClock, AlarmClockOff } from "lucide-react";
import {
  SNOOZE_CHOICE_LABEL,
  SNOOZE_CHOICES,
  snoozeUntil,
  type SnoozeInput,
  type SnoozeItemType,
  type SnoozeView,
} from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/toast";
import { ApiError, del, get, api } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { useTunables } from "@/features/tunables/api";
import { orgZone } from "@/lib/org-zone";

export type SnoozeTarget = Omit<SnoozeInput, "until">;

const KEY = liveKey("snooze", "mine");

/** My running snoozes. Managers only; refreshes every minute so ones that end reappear. */
export function useSnoozes(enabled = true) {
  return useQuery({ queryKey: KEY, queryFn: () => get<SnoozeView[]>("/api/follow-up/snoozes"), enabled, refetchInterval: 60_000 });
}

/** "approvals:call_out:co_1" → running snooze, for quick lookups. */
export function useSnoozedKeys(enabled = true): Map<string, SnoozeView> {
  const now = new Date().toISOString();
  const list = useSnoozes(enabled).data ?? [];
  return new Map(list.filter((s) => s.until > now).map((s) => [`${s.itemType}:${s.itemId}`, s]));
}

export function useSnoozeActions() {
  const qc = useQueryClient();
  const toast = useToast();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["snooze"] });
    // Today's counts leave snoozed items out.
    qc.invalidateQueries({ queryKey: ["shift"] });
  };
  const snooze = useMutation({
    mutationFn: (v: SnoozeInput) => api<SnoozeView>("/api/follow-up/snoozes", { method: "PUT", body: JSON.stringify(v) }),
    onSuccess: (v) => {
      refresh();
      toast(`Snoozed until ${untilLabel(v.until)}.`);
    },
    onError: (e) => toast(e instanceof ApiError && e.status === 404 ? "That isn't waiting any more." : "Couldn't snooze it. Try again.", "error"),
  });
  const wake = useMutation({
    mutationFn: (v: { itemType: SnoozeItemType; itemId: string }) => del(`/api/follow-up/snoozes/${v.itemType}/${encodeURIComponent(v.itemId)}`),
    onSuccess: () => {
      refresh();
      toast("Back in your list.");
    },
  });
  return { snooze, wake };
}

/** "3:40 PM" today, "Tomorrow 8:00 AM", "Mon, Dec 21 8:00 AM". */
export function untilLabel(iso: string, now = new Date()): string {
  const end = new Date(iso);
  const time = end.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (end.toDateString() === now.toDateString()) return time;
  if (end.toDateString() === tomorrow.toDateString()) return `tomorrow ${time}`;
  return `${end.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} ${time}`;
}

/** Local "YYYY-MM-DDTHH:MM" for a datetime-local input. */
const localInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** The Snooze button for a row: opens the choices. */
export function SnoozeButton({ target, size = "sm", variant = "ghost", className }: { target: SnoozeTarget; size?: "sm" | "default"; variant?: "ghost" | "outline"; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={size} variant={variant} className={className} onClick={() => setOpen(true)} aria-label={`Snooze: ${target.title}`}>
        <AlarmClock /> Snooze
      </Button>
      {open && <SnoozeDialog target={target} open={open} onOpenChange={setOpen} />}
    </>
  );
}

/** "Snoozed until 3 PM" with a Wake now button, for the Snoozed lists. */
export function SnoozedNote({ snooze }: { snooze: SnoozeView }) {
  const { wake } = useSnoozeActions();
  return (
    <span className="text-muted-foreground inline-flex flex-wrap items-center gap-stack text-xs">
      <AlarmClock className="size-3.5" aria-hidden /> Snoozed until {untilLabel(snooze.until)}
      <Button size="sm" variant="ghost" onClick={() => wake.mutate(snooze)} loading={wake.isPending} aria-label={`Wake now: ${snooze.title}`}>
        <AlarmClockOff /> Wake now
      </Button>
    </span>
  );
}

export function SnoozeDialog({ target, open, onOpenChange }: { target: SnoozeTarget; open: boolean; onOpenChange: (o: boolean) => void }) {
  const titleId = useId();
  const { snooze } = useSnoozeActions();
  // Settings > Notifications and texts, "Snoozed items come back at" (docs/adr/0052).
  const morning = useTunables()["notify.snoozeMorningHour"];
  const [pick, setPick] = useState(() => localInput(snoozeUntil("tomorrow", new Date(), orgZone(), morning)));
  const go = (until: Date) => snooze.mutate({ ...target, until: until.toISOString() }, { onSuccess: () => onOpenChange(false) });
  const picked = pick ? new Date(pick) : null;
  const pickError = picked && picked.getTime() <= Date.now() ? "Pick a time later than now." : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} aria-labelledby={titleId}>
      <DialogHeader>
        <DialogTitle id={titleId}>Snooze</DialogTitle>
        <DialogDescription>
          Hide “{target.title}” from your lists and counts until then. It comes back with a notification. Nobody else's list changes.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-stack" role="group" aria-label="Snooze until">
        {SNOOZE_CHOICES.map((c) => {
          const until = snoozeUntil(c, new Date(), orgZone(), morning);
          return (
            <Button key={c} variant="outline" className="h-11 justify-between" onClick={() => go(until)} disabled={snooze.isPending}>
              <span>{SNOOZE_CHOICE_LABEL[c]}</span>
              <span className="text-muted-foreground text-xs">{untilLabel(until.toISOString())}</span>
            </Button>
          );
        })}
      </div>
      <Field label="Or pick a time" error={pickError}>
        <Input type="datetime-local" value={pick} onChange={(e) => setPick(e.target.value)} />
      </Field>
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button onClick={() => picked && go(picked)} disabled={!picked || !!pickError || snooze.isPending} loading={snooze.isPending}>
          Snooze until then
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
