/**
 * Draft schedules (SCH6, docs/adr/0013): the calendar's publish bar and dialog, and the
 * Settings card that turns draft schedules on or off.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { EyeOff, Send } from "lucide-react";
import { addDays, endOfMonth, type PublishResult, type PublishingState } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/toast";
import { useConfirm } from "@/components/confirm";
import { useCan } from "@/lib/auth";
import { api, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { errorMessage, formatDay, todayLocal } from "./lib";
import { usePublishing, useRefreshShifts } from "./api";
import { PrePublishCheck } from "./publish-check";
import { DRAFT_HATCH } from "./chip";
import { cn } from "@/lib/utils";

const nice = (d: string) => formatDay(d, { month: "short", day: "numeric", year: "numeric" });

/** Shown above the calendar while draft schedules are on. */
export function PublishBar() {
  const state = usePublishing();
  const canPublish = useCan("settings");
  const [open, setOpen] = useState(false);
  const s = state.data;
  if (!s?.publishedThrough) return null;
  const drafts = s.draftCount > 0;
  return (
    <div
      role="region"
      aria-label="Draft schedule"
      className={cn(
        "flex flex-wrap items-center gap-x-stack gap-y-stack rounded-card border border-dashed px-3 py-2 text-sm",
        // CLV15: while there are unpublished shifts, the bar stays in view.
        drafts ? cn("bg-popover shadow-raised border-status-draft-foreground/50 sticky top-[calc(4rem+env(safe-area-inset-top))] z-tabbar md:top-2", DRAFT_HATCH) : "bg-info/8",
      )}
    >
      <EyeOff className={cn("size-4 shrink-0", drafts ? "text-status-draft-foreground" : "text-info")} aria-hidden />
      <span className="min-w-0 flex-1">
        {drafts ? (
          <>
            <strong className="tabular-nums">{s.draftCount}</strong> unpublished {s.draftCount === 1 ? "shift" : "shifts"} (hatched). Scribes see shifts through{" "}
            <strong>{nice(s.publishedThrough)}</strong>.
          </>
        ) : (
          <>
            Scribes see shifts through <strong>{nice(s.publishedThrough)}</strong>. Shifts after that are drafts until you publish.
          </>
        )}
      </span>
      {canPublish ? (
        <Button size="sm" onClick={() => setOpen(true)}>
          <Send /> {drafts ? "Publish…" : "Send changes…"}
        </Button>
      ) : (
        <span className="text-muted-foreground text-xs">A senior manager publishes the schedule.</span>
      )}
      <PublishDialog open={open} state={s} onClose={() => setOpen(false)} />
    </div>
  );
}

function PublishDialog({ open, state, onClose }: { open: boolean; state: PublishingState; onClose: () => void }) {
  const toast = useToast();
  const refresh = useRefreshShifts();
  const suggested = () => {
    if (!state.draftCount && state.publishedThrough) return state.publishedThrough;
    const after = addDays(state.publishedThrough ?? todayLocal(), 1);
    const eom = endOfMonth(after);
    return state.lastDraftDate && state.lastDraftDate < eom ? state.lastDraftDate : eom;
  };
  const [through, setThrough] = useState(suggested);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setThrough(suggested());
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const publish = useMutation({
    mutationFn: () => post<PublishResult>("/api/calendar/publish", { through }),
    onSuccess: (r) => {
      toast(
        r.published
          ? `Published ${r.published} shifts. ${r.scribesNotified} scribes were told what changed.`
          : r.scribesNotified
            ? `No new shifts. ${r.scribesNotified} scribes were told what changed.`
            : "Nothing new and nothing changed, so no one was told.",
      );
      refresh();
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} aria-labelledby="publish-title" className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle id="publish-title">{state.draftCount ? "Publish the schedule" : "Send schedule changes"}</DialogTitle>
        <DialogDescription>
          {state.draftCount
            ? "Draft shifts up to this date become visible to scribes at once. Each scribe gets one notice with only what's new or changed for them, and open shifts go up for pickup. Later shifts stay drafts."
            : "No new drafts. Each scribe whose shifts changed since the last publish gets one notice with only those changes. Scribes with no changes hear nothing."}
        </DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-stack"
        onSubmit={(e) => {
          e.preventDefault();
          publish.mutate();
        }}
      >
        <div className="grid gap-inner">
          <Label htmlFor="publish-through">Publish through</Label>
          <Input id="publish-through" type="date" required min={todayLocal()} value={through} onChange={(e) => setThrough(e.target.value)} />
        </div>
        {open && through && state.draftCount > 0 && <PrePublishCheck through={through} onGo={onClose} />}
        {error && <p className="text-destructive text-sm" role="alert">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={publish.isPending}>
            {state.draftCount ? "Publish" : "Send changes"} through {through ? formatDay(through, { month: "short", day: "numeric" }) : "…"}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** Settings > Schedule: draft schedules on or off. */
export function DraftSchedulesSetting() {
  const state = usePublishing();
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = useRefreshShifts();
  const [through, setThrough] = useState(() => endOfMonth(todayLocal()));
  const save = useMutation({
    mutationFn: (body: { enabled: boolean; publishedThrough?: string }) => api<PublishingState>("/api/calendar/publishing", { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: (s) => {
      toast(s.publishedThrough ? `Draft schedules on. Shifts after ${nice(s.publishedThrough)} start as drafts.` : "Draft schedules off. Every shift is published.");
      refresh();
    },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  const on = !!state.data?.publishedThrough;
  return (
    <div className="grid gap-stack">
      <div className="flex items-start justify-between gap-group">
        <div>
          <p className="text-sm font-medium" id="drafts-label">Draft schedules</p>
          <p className="text-muted-foreground text-xs">
            Build next month privately, then publish it to scribes at once with one notification. Shifts after the date you pick start as drafts.
          </p>
        </div>
        <Switch
          aria-labelledby="drafts-label"
          checked={on}
          disabled={state.isPending || save.isPending}
          onCheckedChange={async (v) => {
            if (v) return save.mutate({ enabled: true, publishedThrough: through });
            const n = state.data?.draftCount ?? 0;
            if (n && !(await confirm({ title: "Turn off draft schedules?", description: `${n} draft shifts will be published to scribes now.`, confirmLabel: "Publish and turn off" }))) return;
            save.mutate({ enabled: false });
          }}
        />
      </div>
      {!on && (
        <div className="flex items-center gap-stack">
          <Label htmlFor="drafts-from" className="text-muted-foreground text-xs font-normal">Scribes already see shifts through</Label>
          <Input id="drafts-from" type="date" className="h-8 w-40" value={through} min={todayLocal()} onChange={(e) => setThrough(e.target.value)} />
        </div>
      )}
      {on && state.data && (
        <p className="text-muted-foreground text-xs">
          Published through {nice(state.data.publishedThrough!)}; {state.data.draftCount} draft shifts. Publish from the Calendar.
        </p>
      )}
    </div>
  );
}

/** Settings > Schedule: travel time between Sites (PRO7). */
function TravelSetting() {
  const q = useQuery({ queryKey: liveKey("schedule_settings", "travel"), queryFn: () => get<{ travelMinutes: number | null }>("/api/calendar/travel") });
  const toast = useToast();
  const [minutes, setMinutes] = useState("");
  useEffect(() => {
    if (q.data) setMinutes(q.data.travelMinutes == null ? "" : String(q.data.travelMinutes));
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api("/api/calendar/travel", { method: "PUT", body: JSON.stringify({ travelMinutes: minutes ? Number(minutes) : null }) }),
    onSuccess: () => toast(minutes ? `Travel warnings at under ${minutes} minutes.` : "Travel warnings off."),
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <form
      className="grid gap-inner"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Label htmlFor="travel-min">Travel time between sites <span className="text-muted-foreground font-normal">(minutes, blank = off)</span></Label>
      <p className="text-muted-foreground text-xs">Warn when a scribe's back-to-back shifts at different sites leave less time than this to get there.</p>
      <div className="flex gap-stack">
        <Input id="travel-min" type="number" min={5} max={240} className="w-28" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        <Button type="submit" variant="outline" loading={save.isPending}>Save</Button>
      </div>
    </form>
  );
}

/** Settings card for the calendar: draft schedules and travel time. */
export function CalendarSettingsCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Calendar</CardTitle>
        <CardDescription>Publishing schedules to scribes, and travel time between sites.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6">
        <DraftSchedulesSetting />
        <TravelSetting />
      </CardContent>
    </Card>
  );
}
