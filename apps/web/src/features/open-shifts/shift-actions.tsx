/**
 * One row of actions for an Open Shift, used by Coverage and Open Shifts alike (round 2 FIL1, FIL2,
 * round 3 CVG7 to CVG9):
 * - The best match as one button with the reason under it ("Why Drew: trained here · 27 h that week").
 * - Suggest (ranked list), Call list (CHF3: tap to call or text, one tap per outcome), Ask standby, Announce.
 * - The bonus as a chip on the same row; tap it to add or change it (FIL6).
 * - Optional labelled selects "How it's filled" and "Assign to" (CVG8).
 * After an assign the row collapses to "Assigned to Drew · Undo" for a few seconds (CVG9), via
 * useRecentAssignments() on the page. A small "What happened" timeline sits under it (FIL8).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { BadgeDollarSign, Check, Hand, History, Megaphone, Undo2 } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { COVERAGE_LOG_LABEL, FILL_MODE_LABEL, FILL_MODES, formatIncentive, type CalendarLookups, type CoverageGap, type FillMode } from "@scribe-ops/shared";
import { timeAgo } from "@/components/assistant/api";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ScribeOptions, useArmedPicker } from "@/features/calendar/parts";
import { centsToDollars, dollarsToCents } from "@/features/shifts/perks";
import { patch } from "@/lib/api";
import { cn } from "@/lib/utils";
import { SmartAssignButton } from "./smart-assign";
import { CallListButton } from "@/features/chief-ops/call-list";

/** How long the "Assigned to Drew · Undo" row stays before it goes. */
export const UNDO_ASSIGN_MS = 6000;

/** What a row needs to know about its Shift. */
export interface ActionShift {
  id: string;
  /** "Thu, Dec 18 · 8:00 AM to 4:00 PM · Dr. Okafor": names the Shift for screen readers and dialogs. */
  label: string;
  siteId: string;
  incentiveCents: number | null;
  incentiveNote?: string | null;
  /** Only known on Open Shifts; left alone when undefined. */
  precharted?: boolean;
  fillMode?: FillMode;
  /** A Posted Shift: still the poster's until someone takes it. */
  postedByScribeId?: string | null;
}

function useRefetchShifts() {
  const qc = useQueryClient();
  return () => Promise.all(["shift", "shift_request", "coverage", "drop_request"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

export function useAssignShift() {
  const refetch = useRefetchShifts();
  return useMutation({
    mutationFn: (v: { shiftId: string; scribeId: string | null }) => patch(`/api/shifts/${v.shiftId}`, { scribeId: v.scribeId }),
    onSettled: refetch,
  });
}

export interface RecentAssignment {
  shiftId: string;
  name: string;
  /** Who held it before: null for an open Shift, the poster for a Posted Shift. */
  undoTo: string | null;
}

/**
 * The page's recently assigned Shifts (CVG9). Rows read `recent.get(id)` to show the confirmation
 * in place, and the page keeps the Shift on screen meanwhile (see `keepRecent`).
 */
export function useRecentAssignments() {
  const [recent, setRecent] = useState<Map<string, RecentAssignment>>(new Map());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const assign = useAssignShift();
  const toast = useToast();
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const drop = useCallback((id: string) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setRecent((m) => {
      const n = new Map(m);
      n.delete(id);
      return n;
    });
  }, []);
  const add = useCallback(
    (a: RecentAssignment) => {
      setRecent((m) => new Map(m).set(a.shiftId, a));
      clearTimeout(timers.current.get(a.shiftId));
      timers.current.set(a.shiftId, setTimeout(() => drop(a.shiftId), UNDO_ASSIGN_MS));
    },
    [drop],
  );
  /** Assign, then show the confirmation row. Resolves true when it saved. */
  const run = (shiftId: string, scribeId: string, name: string, undoTo: string | null = null) =>
    assign.mutateAsync({ shiftId, scribeId }).then(
      () => (add({ shiftId, name, undoTo }), true),
      () => false,
    );
  const undo = (a: RecentAssignment) => {
    drop(a.shiftId);
    assign.mutate({ shiftId: a.shiftId, scribeId: a.undoTo }, { onSuccess: () => toast(a.undoTo ? "Undone. The shift is back with the scribe who posted it." : "Undone. The shift is open again.") });
  };
  return { recent, add, run, undo, assign };
}

/** Keeps rows that were just assigned on screen, where they were, until their Undo runs out. */
export function keepRecent<T extends { id: string; startsAt: string }>(list: T[], seen: Map<string, T>, recent: Map<string, RecentAssignment>): T[] {
  for (const s of list) seen.set(s.id, s);
  const ids = new Set(list.map((s) => s.id));
  const extra = [...recent.keys()].filter((id) => !ids.has(id)).flatMap((id) => (seen.get(id) ? [seen.get(id)!] : []));
  return extra.length ? [...list, ...extra].sort((a, b) => a.startsAt.localeCompare(b.startsAt)) : list;
}

/** The row an assigned Shift collapses to (CVG9). */
export function AssignedRow({ a, label, onUndo, className }: { a: RecentAssignment; label: string; onUndo: () => void; className?: string }) {
  return (
    <div role="status" className={cn("bg-success/10 flex flex-wrap items-center justify-between gap-stack px-4 py-3 text-sm", className)}>
      <span className="min-w-0">
        <Check className="text-success mr-1.5 inline size-4" aria-hidden />
        Assigned to <span className="font-medium">{a.name}</span>
        <span className="text-muted-foreground"> · {label}</span>
      </span>
      <Button size="sm" variant="outline" onClick={onUndo}>
        <Undo2 /> Undo
      </Button>
    </div>
  );
}

/** "Why Drew: trained here · 27 h that week · worked with Dr. Okafor 4×" (FIL3). */
export function whyLine(name: string, reasons: string[]) {
  return reasons.length ? `Why ${name.split(" ")[0]}: ${reasons.slice(0, 3).join(" · ")}` : null;
}

export function ShiftActions({
  shift: s,
  best,
  suggestedBonus,
  standby = 0,
  onAskStandby,
  askingStandby,
  announceTo,
  onAnnounce,
  scribes,
  onFillMode,
  fillModePending,
  onAssign,
  assigning,
}: {
  shift: ActionShift;
  /** Best eligible scribe, when known. */
  best?: CoverageGap["best"];
  /** Coverage's bonus suggestion ("Suggested $25: hard to fill on Fridays"). */
  suggestedBonus?: CoverageGap["suggestion"];
  standby?: number;
  onAskStandby?: () => void;
  askingStandby?: boolean;
  /** Link to announce this Shift (Coverage), or a handler (Open Shifts ticks it and opens the composer). */
  announceTo?: string;
  onAnnounce?: () => void;
  /** Shows the "Assign to" picker. */
  scribes?: CalendarLookups["scribes"];
  /** Shows "How it's filled" for a Shift nobody posted. */
  onFillMode?: (m: FillMode) => void;
  fillModePending?: boolean;
  onAssign: (scribeId: string, name: string) => void;
  assigning?: boolean;
}) {
  const [bonusOpen, setBonusOpen] = useState(false);
  // The "Assign to" list fills in when someone reaches for it (useArmedPicker).
  const picker = useArmedPicker();
  const why = best ? whyLine(best.name, best.reasons) : null;
  const pickable = (scribes ?? []).filter((x) => x.id !== s.postedByScribeId);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-inner">
        {best && (
          <Button size="sm" loading={assigning} aria-describedby={why ? `why-${s.id}` : undefined} onClick={() => onAssign(best.scribeId, best.name)}>
            Assign {best.name.split(" ")[0]}
          </Button>
        )}
        <SmartAssignButton shiftId={s.id} title={s.label} />
        <CallListButton shiftId={s.id} title={s.label} variant="ghost" />
        {standby > 0 && onAskStandby && (
          <Button size="sm" variant="outline" loading={askingStandby} onClick={onAskStandby}>
            <Hand /> Ask standby ({standby})
          </Button>
        )}
        {announceTo ? (
          <Button size="sm" variant="ghost" asChild>
            <Link to={announceTo} aria-label={`Announce ${s.label}`}>
              <Megaphone /> Announce
            </Link>
          </Button>
        ) : onAnnounce ? (
          <Button size="sm" variant="ghost" onClick={onAnnounce} aria-label={`Announce ${s.label}`}>
            <Megaphone /> Announce
          </Button>
        ) : null}
        <BonusChip cents={s.incentiveCents} suggested={suggestedBonus} onClick={() => setBonusOpen(true)} label={s.label} />
      </div>
      {why && (
        <p id={`why-${s.id}`} className="text-muted-foreground text-xs">
          {why}
        </p>
      )}
      {(onFillMode || scribes) && (
        <div className="grid gap-stack sm:grid-cols-2 lg:max-w-xl">
          {onFillMode && !s.postedByScribeId && s.fillMode && (
            <div className="space-y-1">
              <Label htmlFor={`fill-${s.id}`} className="text-muted-foreground text-xs font-normal">
                Fill mode
              </Label>
              <NativeSelect id={`fill-${s.id}`} className="w-full" value={s.fillMode} disabled={fillModePending} onChange={(e) => onFillMode(e.target.value as FillMode)}>
                {FILL_MODES.map((m) => (
                  <NativeSelectOption key={m} value={m}>
                    {FILL_MODE_LABEL[m]}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          )}
          {scribes && (
            <div className="space-y-1">
              <Label htmlFor={`assign-${s.id}`} className="text-muted-foreground text-xs font-normal">
                Assign to
              </Label>
              <NativeSelect
                id={`assign-${s.id}`}
                className="w-full"
                value=""
                disabled={assigning || pickable.length === 0}
                {...picker.arm}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id) onAssign(id, pickable.find((x) => x.id === id)?.name ?? "the scribe");
                }}
              >
                <NativeSelectOption value="">Choose a scribe</NativeSelectOption>
                {picker.armed && <ScribeOptions scribes={pickable} siteId={s.siteId} />}
              </NativeSelect>
            </div>
          )}
        </div>
      )}
      {bonusOpen && <BonusDialog shift={s} suggested={suggestedBonus?.cents ?? null} onClose={() => setBonusOpen(false)} />}
    </div>
  );
}

/** The bonus on the action row: "$25 bonus", "Add $25 bonus?" (suggested) or "Add bonus" (FIL6). */
function BonusChip({ cents, suggested, onClick, label }: { cents: number | null; suggested?: CoverageGap["suggestion"]; onClick: () => void; label: string }) {
  const hint = !cents && suggested?.cents ? `Suggested: ${suggested.reason}` : undefined;
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint}
      className={cn(
        "inline-flex h-8 items-center gap-inner rounded-pill border px-3 text-xs font-medium pointer-coarse:h-11 [&>svg]:size-3.5",
        cents ? "bg-success/15 text-success border-transparent" : suggested?.cents ? "border-dashed text-foreground hover:bg-accent" : "text-muted-foreground hover:bg-accent",
      )}
    >
      <BadgeDollarSign aria-hidden />
      {cents ? `${formatIncentive(cents)} bonus` : suggested?.cents ? `Add ${formatIncentive(suggested.cents)} bonus?` : "Add bonus"}
      <span className="sr-only">{cents ? `, ${label}. Change it` : `, ${label}`}</span>
    </button>
  );
}

function BonusDialog({ shift: s, suggested, onClose }: { shift: ActionShift; suggested: number | null; onClose: () => void }) {
  const refetch = useRefetchShifts();
  const toast = useToast();
  const [bonus, setBonus] = useState(centsToDollars(s.incentiveCents ?? suggested));
  const [note, setNote] = useState(s.incentiveNote ?? "");
  const [precharted, setPrecharted] = useState(!!s.precharted);
  const save = useMutation({
    mutationFn: () => {
      const cents = dollarsToCents(bonus);
      return patch(`/api/shifts/${s.id}`, {
        incentiveCents: cents,
        incentiveNote: cents ? note.trim() || null : null,
        ...(s.precharted === undefined ? {} : { precharted }),
      });
    },
    onSuccess: () => {
      toast("Bonus saved.");
      onClose();
    },
    onSettled: refetch,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-sm">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <DialogHeader>
          <DialogTitle>{s.precharted === undefined ? "Bonus" : "Bonus and precharting"}</DialogTitle>
          <DialogDescription>{s.label}. Scribes see it when picking up. Leave it empty for no bonus.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          <Label htmlFor={`bonus-${s.id}`}>Bonus ($)</Label>
          <Input id={`bonus-${s.id}`} inputMode="decimal" placeholder="None" value={bonus} onChange={(e) => setBonus(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`bonus-note-${s.id}`}>Bonus note (optional)</Label>
          <Input id={`bonus-note-${s.id}`} maxLength={120} disabled={!dollarsToCents(bonus)} value={note} onChange={(e) => setNote(e.target.value)} />
          <p className="text-muted-foreground text-xs">For example: per hour, or if picked up by Friday.</p>
        </div>
        {s.precharted !== undefined && (
          <label className="flex min-h-11 items-center gap-stack text-sm">
            <Checkbox checked={precharted} onChange={(e) => setPrecharted(e.target.checked)} /> Precharted
          </label>
        )}
        {save.isError && <p className="text-destructive text-sm">Couldn't save the bonus. Try again.</p>}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            Save
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

// ---- What happened (FIL8) ------------------------------------------------------------------

export interface TimelineStep {
  at: string;
  text: string;
}

/** Opened, announced, requested by Sam… newest last, behind a small toggle. */
export function ShiftTimeline({ steps, id }: { steps: TimelineStep[]; id: string }) {
  const [open, setOpen] = useState(false);
  const sorted = [...steps].sort((a, b) => a.at.localeCompare(b.at));
  if (!sorted.length) return null;
  return (
    <div className="text-xs">
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground inline-flex min-h-8 items-center gap-inner pointer-coarse:min-h-11"
        aria-expanded={open}
        aria-controls={`timeline-${id}`}
        onClick={() => setOpen((v) => !v)}
      >
        <History className="size-3.5" aria-hidden /> {open ? "Hide what happened" : `What happened (${sorted.length})`}
      </button>
      {open && (
        <ol id={`timeline-${id}`} className="border-border mt-1 ml-1.5 space-y-1 border-l pl-3">
          {sorted.map((st, i) => (
            <li key={i} className="relative">
              <span className="bg-muted-foreground absolute top-1.5 -left-[0.95rem] size-1.5 rounded-pill" aria-hidden />
              {st.text} <span className="text-muted-foreground" title={new Date(st.at).toLocaleString()}>{timeAgo(st.at)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Timeline steps from what Coverage knows about a gap. */
export function gapSteps(g: Pick<CoverageGap, "openedAt" | "history" | "postedBy">): TimelineStep[] {
  return [
    ...(g.openedAt ? [{ at: g.openedAt, text: g.postedBy ? `Posted by ${g.postedBy}` : "Opened" }] : []),
    ...g.history.map((h) => ({ at: h.at, text: `${COVERAGE_LOG_LABEL[h.kind]}${h.by ? ` by ${h.by}` : ""}` })),
  ];
}
