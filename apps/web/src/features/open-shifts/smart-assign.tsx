/**
 * Owned by workstream 4. Smart Assign (SCH8): who to put on a Shift, ranked by pairing history,
 * the Provider's preferred and do-not-pair Scribes, site training, standby, conflicts and
 * overtime. One tap assigns; a manager can still pick anyone from the calendar.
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

function SmartAssignDialog({ shiftId, title, onClose }: { shiftId: string; title: string; onClose: () => void }) {
  const q = useCandidates(shiftId);
  const assign = useAssign();
  const toast = useToast();
  const [showAll, setShowAll] = useState(false);
  const list = q.data ?? [];
  const eligible = list.filter((c) => c.eligible);
  const shown = showAll ? list : eligible.slice(0, 8);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Suggested scribes</DialogTitle>
        <DialogDescription>{title}. Ranked by who knows the provider, site training, standby, and hours that week.</DialogDescription>
      </DialogHeader>
      <div className="max-h-[60vh] space-y-1.5 overflow-y-auto">
        {q.isPending && <Skeleton className="h-24" />}
        {q.isError && <QueryError message="Couldn't rank scribes." onRetry={() => q.refetch()} />}
        {q.data && eligible.length === 0 && !showAll && <p className="text-muted-foreground py-4 text-center text-sm">Nobody is free for this shift without a conflict.</p>}
        {shown.map((c, i) => (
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
                    toast(`Assigned to ${c.name}`);
                    onClose();
                  },
                },
              )
            }
          />
        ))}
      </div>
      <DialogFooter>
        {list.length > eligible.slice(0, 8).length && (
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
    <div className={cn("flex items-start justify-between gap-3 rounded-md border px-3 py-2", top && "border-primary/40 bg-primary/5", !c.eligible && "opacity-70")}>
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5 font-medium">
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
        </div>
        {c.why ? (
          <div className="text-destructive text-xs">{c.why}</div>
        ) : (
          <div className="text-muted-foreground text-xs">{c.reasons.slice(0, 3).join(" · ")}</div>
        )}
        <ShiftWarnings warnings={c.warnings.filter((w) => w.kind.startsWith("overtime"))} />
      </div>
      <Button size="sm" variant={top ? "default" : "outline"} loading={loading} onClick={onAssign}>
        Assign
      </Button>
    </div>
  );
}
