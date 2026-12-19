/**
 * Owned by workstream 4. Smart assign (SCH8): who to put on a Shift, ranked by pairing history,
 * the Provider's preferred and do-not-pair Scribes, site training, standby, conflicts and
 * overtime. One tap assigns; a manager can still pick anyone from the calendar. Round 3 (CVG7):
 * eligible scribes first, the rest under their own heading, and each one's hours that week.
 */
import { useState } from "react";
import { Ban, Heart, Sparkles, UserRoundCheck } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Candidate } from "@scribe-ops/shared";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { patch } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useCandidates } from "./coverage-api";

export function SmartAssignButton({ shiftId, title, size = "sm", variant = "outline" }: { shiftId: string; title: string; size?: "sm" | "default"; variant?: "outline" | "default" | "ghost" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={size} variant={variant} onClick={() => setOpen(true)} aria-label={`Suggest a scribe for ${title}`}>
        <Sparkles /> Suggest
      </Button>
      {open && <SmartAssignDialog shiftId={shiftId} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

export function useAssign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { shiftId: string; scribeId: string }) => patch(`/api/shifts/${v.shiftId}`, { scribeId: v.scribeId }),
    onSettled: () => Promise.all(["shift", "shift_request", "coverage"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
}

/** "27 h that week" from the ranking's reasons; none listed means nothing scheduled yet. */
export function weekHours(c: Candidate) {
  const m = c.reasons.map((r) => /^(\d+) h that week$/.exec(r)).find(Boolean);
  return m ? Number(m[1]) : 0;
}

/** CVG7: scribes who can take it first, then the rest under their own heading with why not. */
function SmartAssignDialog({ shiftId, title, onClose }: { shiftId: string; title: string; onClose: () => void }) {
  const q = useCandidates(shiftId);
  const assign = useAssign();
  const toast = useToast();
  const [showAll, setShowAll] = useState(false);
  const list = q.data ?? [];
  const eligible = list.filter((c) => c.eligible);
  const others = list.filter((c) => !c.eligible);
  const shown = showAll ? eligible : eligible.slice(0, 8);
  const row = (c: Candidate, i: number) => (
    <CandidateRow
      key={c.scribeId}
      c={c}
      top={i === 0 && c.eligible}
      loading={assign.isPending && assign.variables?.scribeId === c.scribeId}
      onAssign={() =>
        assign.mutate(
          { shiftId, scribeId: c.scribeId },
          {
            onSuccess: () => {
              toast(`Assigned to ${c.name}.`);
              onClose();
            },
          },
        )
      }
    />
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Suggested scribes</DialogTitle>
        <DialogDescription>{title}. Ranked by who knows the provider, site training, standby, and hours that week.</DialogDescription>
      </DialogHeader>
      <div className="max-h-[60vh] space-y-3 overflow-y-auto">
        {q.isPending && <Skeleton className="h-24" />}
        {q.isError && <QueryError message="Couldn't rank scribes." onRetry={() => q.refetch()} />}
        {q.data && (
          <section className="space-y-1.5" aria-labelledby={`eligible-${shiftId}`}>
            <h3 id={`eligible-${shiftId}`} className="text-sm font-medium">
              Can take it ({eligible.length})
            </h3>
            {eligible.length === 0 ? <p className="text-muted-foreground py-2 text-sm">Nobody is free for this shift without a conflict.</p> : shown.map(row)}
          </section>
        )}
        {showAll && others.length > 0 && (
          <section className="space-y-1.5" aria-labelledby={`others-${shiftId}`}>
            <h3 id={`others-${shiftId}`} className="text-sm font-medium">
              Not a good fit ({others.length})
            </h3>
            <p className="text-muted-foreground text-xs">You can still assign them; each says why they weren't suggested.</p>
            {others.map((c) => row(c, 1))}
          </section>
        )}
      </div>
      <DialogFooter>
        {(eligible.length > 8 || others.length > 0) && (
          <Button variant="ghost" onClick={() => setShowAll((x) => !x)}>
            {showAll ? "Show suggestions only" : `Show everyone (${list.length})`}
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>Close</Button>
      </DialogFooter>
    </Dialog>
  );
}

function CandidateRow({ c, top, loading, onAssign }: { c: Candidate; top: boolean; loading: boolean; onAssign: () => void }) {
  return (
    <div className={cn("flex items-start justify-between gap-stack rounded-control border px-3 py-2", top && "selected border-brand/40", !c.eligible && "opacity-70")}>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-inner font-medium">
          {c.name}
          {top && (
            <Badge variant="info">
              <UserRoundCheck /> Best match
            </Badge>
          )}
          {c.pref === "preferred" && (
            <Badge variant="success">
              <Heart /> Preferred
            </Badge>
          )}
          {c.pref === "avoid" && (
            <Badge variant="destructive">
              <Ban /> Do not pair
            </Badge>
          )}
          {c.onStandby && <Badge variant="outline">On standby</Badge>}
          {c.wantsMoreHours && <Badge variant="info">Wants more hours</Badge>}
        </div>
        {c.why ? (
          <div className="text-warning-foreground text-xs">Not suggested: {c.why}</div>
        ) : (
          <div className="text-muted-foreground text-xs">{c.reasons.filter((r) => !/ h that week$/.test(r)).slice(0, 3).join(" · ")}</div>
        )}
        <div className="text-muted-foreground text-xs tabular-nums">{weekHours(c)} h scheduled that week</div>
        <ShiftWarnings warnings={c.warnings.filter((w) => w.kind.startsWith("overtime"))} />
      </div>
      <Button size="sm" variant={top ? "default" : "outline"} loading={loading} onClick={onAssign} aria-label={`Assign ${c.name}`}>
        Assign
      </Button>
    </div>
  );
}
