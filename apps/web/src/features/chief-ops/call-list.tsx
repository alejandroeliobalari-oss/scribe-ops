/**
 * Call-out call list (CHF3, docs/adr/0047). From a call-out or an open shift: the Smart Assign order
 * with tap to call and tap to text, and one tap per person for what happened (no answer, left
 * message, declined, said yes). Each tap is saved on the shift's history, so "Explain this shift"
 * and the next chief see who was already called. "Said yes" offers to assign them.
 */
import { useState } from "react";
import { Check, ListOrdered, MessageSquare, Phone } from "lucide-react";
import { CALL_OUTCOME_LABEL, CALL_OUTCOMES, callListText, type CallListEntry, type CallOutcome } from "@scribe-ops/shared";
import { timeAgo } from "@/components/assistant/api";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { useAssignShift } from "@/features/open-shifts/shift-actions";
import { cn } from "@/lib/utils";
import { chiefOpsError, useCallList, useChiefOpsActions } from "./api";

export function CallListButton({ shiftId, title, size = "sm", variant = "outline" }: { shiftId: string; title: string; size?: "sm" | "default"; variant?: "outline" | "ghost" }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={size} variant={variant} onClick={() => setOpen(true)} aria-label={`Call list for ${title}`}>
        <ListOrdered /> Call list
      </Button>
      {open && <CallListDialog shiftId={shiftId} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

const OUTCOME_TONE: Record<CallOutcome, "outline" | "success" | "warning" | "info"> = {
  no_answer: "outline",
  left_message: "info",
  declined: "warning",
  said_yes: "success",
};

export function CallListDialog({ shiftId, title, onClose }: { shiftId: string; title: string; onClose: () => void }) {
  const q = useCallList(shiftId);
  const { recordCall } = useChiefOpsActions();
  const assign = useAssignShift();
  const toast = useToast();
  const [showAll, setShowAll] = useState(false);
  const list = q.data?.entries ?? [];
  const eligible = list.filter((e) => e.eligible);
  const shown = showAll ? list : eligible.slice(0, 12);
  const called = list.filter((e) => e.last).length;
  const error = chiefOpsError(recordCall.error ?? assign.error);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-xl" fullScreenOnPhone aria-labelledby="call-list-title">
      <DialogHeader>
        <DialogTitle id="call-list-title">Call list</DialogTitle>
        <DialogDescription>
          {q.data?.label ?? title}. Best match first. Tap to call or text, then tap what happened so the next person knows.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-2">
        {q.isPending && <Skeleton className="h-40" />}
        {q.isError && <QueryError message="Couldn't load the call list." onRetry={() => q.refetch()} />}
        {q.data && (
          <p className="text-muted-foreground text-xs" aria-live="polite">
            {called ? `${called} of ${list.length} called so far.` : "Nobody called yet."}
          </p>
        )}
        {error && <p className="text-destructive text-sm">{error}</p>}
        {q.data && shown.length === 0 && <p className="text-muted-foreground py-2 text-sm">Nobody is free for this shift without a conflict. Show everyone to call anyway.</p>}
        <ol className="space-y-2" aria-label="Scribes to call, best first">
          {shown.map((e) => (
            <CallRow
              key={e.scribeId}
              e={e}
              text={callListText(e.name.split(" ")[0] ?? e.name, q.data?.label ?? title)}
              pending={recordCall.isPending && recordCall.variables?.scribeId === e.scribeId ? recordCall.variables.outcome : null}
              onOutcome={(outcome) =>
                recordCall.mutate(
                  { shiftId, scribeId: e.scribeId, outcome },
                  { onSuccess: () => toast(`${CALL_OUTCOME_LABEL[outcome]}: saved on the shift's history.`) },
                )
              }
              canAssign={q.data?.status === "open" || q.data?.status === "assigned"}
              assigning={assign.isPending && assign.variables?.scribeId === e.scribeId}
              onAssign={() =>
                assign.mutate(
                  { shiftId, scribeId: e.scribeId },
                  {
                    onSuccess: () => {
                      toast(`Assigned to ${e.name}.`);
                      onClose();
                    },
                  },
                )
              }
            />
          ))}
        </ol>
      </div>
      <DialogFooter>
        {list.length > eligible.slice(0, 12).length && (
          <Button variant="ghost" onClick={() => setShowAll((x) => !x)}>
            {showAll ? "Show best matches only" : `Show everyone (${list.length})`}
          </Button>
        )}
        <Button variant="outline" onClick={onClose}>
          Done
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function CallRow({
  e,
  text,
  pending,
  onOutcome,
  canAssign,
  assigning,
  onAssign,
}: {
  e: CallListEntry;
  text: string;
  pending: CallOutcome | null;
  onOutcome: (o: CallOutcome) => void;
  canAssign: boolean;
  assigning: boolean;
  onAssign: () => void;
}) {
  const tel = e.phone?.replace(/[^\d+]/g, "");
  return (
    <li className={cn("space-y-2 rounded-control border px-3 py-2", e.last?.outcome === "said_yes" && "border-success/50", !e.eligible && "opacity-80")}>
      <div className="flex flex-wrap items-start justify-between gap-stack">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-inner font-medium">
            <span className="text-muted-foreground tabular-nums">{e.rank}.</span> {e.name}
            {e.last && (
              <Badge variant={OUTCOME_TONE[e.last.outcome]}>
                {CALL_OUTCOME_LABEL[e.last.outcome]}
                <span className="sr-only">, by {e.last.byName}</span>
              </Badge>
            )}
          </div>
          <div className="text-muted-foreground text-xs">
            {e.why ? `Not suggested: ${e.why}` : e.reasons.join(" · ") || "No history with this provider"}
            {e.last && ` · ${e.last.byName.split(" ")[0]}, ${timeAgo(e.last.at)}`}
          </div>
        </div>
        {tel ? (
          <div className="flex gap-inner">
            <Button size="sm" variant="outline" asChild>
              <a href={`tel:${tel}`} aria-label={`Call ${e.name}`}>
                <Phone /> Call
              </a>
            </Button>
            <Button size="sm" variant="outline" asChild>
              <a href={`sms:${tel}?body=${encodeURIComponent(text)}`} aria-label={`Text ${e.name}`}>
                <MessageSquare /> Text
              </a>
            </Button>
          </div>
        ) : (
          <span className="text-muted-foreground text-xs">No phone on file</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-inner" role="group" aria-label={`What happened with ${e.name}`}>
        {CALL_OUTCOMES.map((o) => (
          <Button
            key={o}
            size="sm"
            variant={e.last?.outcome === o ? "secondary" : "ghost"}
            aria-pressed={e.last?.outcome === o}
            loading={pending === o}
            onClick={() => onOutcome(o)}
          >
            {e.last?.outcome === o && <Check />}
            {CALL_OUTCOME_LABEL[o]}
          </Button>
        ))}
        {e.last?.outcome === "said_yes" && canAssign && (
          <Button size="sm" className="ml-auto" loading={assigning} onClick={onAssign}>
            Assign {e.name.split(" ")[0]}
          </Button>
        )}
      </div>
    </li>
  );
}
