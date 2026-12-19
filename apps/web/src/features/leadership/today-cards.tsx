/**
 * Today (docs/adr/0038) cards for leadership tools (docs/adr/0048):
 * - New scribe check-ins (CHF4): due check-ins with a Done button that saves a note.
 * - Division goals (SEN3): this week's progress. Hidden when no goals are set.
 */
import { useState } from "react";
import { Link } from "react-router";
import { MessageCircleHeart, Target } from "lucide-react";
import { CHECK_IN_LABEL, type CheckInView } from "@scribe-ops/shared";
import { QueryError } from "@/components/empty-state";
import { NoPatientInfo } from "@/components/no-patient-info";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { formatDate } from "@/lib/format";
import { DashCard } from "@/features/manager-ai/today-dashboard";
import { GoalsList } from "./goals";
import { leadershipError, useCheckIns, useGoals, useLeadershipActions } from "./api";

function CheckInDialog({ c, onClose }: { c: CheckInView; onClose: () => void }) {
  const [note, setNote] = useState("");
  const { checkInDone } = useLeadershipActions();
  const toast = useToast();
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} className="sm:max-w-md" aria-labelledby="check-in-title">
      <DialogHeader>
        <DialogTitle id="check-in-title">
          {CHECK_IN_LABEL[c.milestone]} check-in with {c.scribe.name}
        </DialogTitle>
        <DialogDescription>How is it going? A note is saved to {c.scribe.name.split(" ")[0]}'s Manager Notes.</DialogDescription>
      </DialogHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          checkInDone.mutate({ id: c.id, note: note.trim() || undefined }, { onSuccess: () => (toast("Check-in done.", "success"), onClose()) });
        }}
      >
        <DialogBody>
          <NoPatientInfo value={note} />
          <Field label="Note" optional>
            <Textarea rows={4} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {checkInDone.error && <p className="text-destructive text-sm">{leadershipError(checkInDone.error)}</p>}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={checkInDone.isPending}>
            Mark done
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

export function CheckInsCard() {
  const q = useCheckIns();
  const [open, setOpen] = useState<CheckInView | null>(null);
  if (q.data && !q.data.length) return null;
  return (
    <div id="today-check-ins" className="scroll-mt-20">
      <DashCard id="today-check-ins-title" title="New scribe check-ins" icon={MessageCircleHeart} action={q.data ? <Badge variant="attention">{q.data.length} due</Badge> : undefined}>
        {q.isError ? (
          <QueryError onRetry={() => q.refetch()} />
        ) : !q.data ? (
          <Skeleton className="h-12" />
        ) : (
          <ul className="divide-y text-sm" aria-label="Check-ins due">
            {q.data.slice(0, 6).map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-stack gap-y-1 py-1.5">
                <span className="min-w-0">
                  <Link to={`/scribes/${c.scribe.id}`} className="hover:underline">
                    {c.scribe.name}
                  </Link>
                  <span className="text-muted-foreground"> · {CHECK_IN_LABEL[c.milestone]}, due {formatDate(c.dueDate)}</span>
                </span>
                <Button size="sm" variant="outline" onClick={() => setOpen(c)} aria-label={`Do the ${CHECK_IN_LABEL[c.milestone].toLowerCase()} check-in with ${c.scribe.name}`}>
                  Done
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DashCard>
      {open && <CheckInDialog c={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function GoalsCard({ division }: { division: string | null }) {
  const q = useGoals(division);
  if (q.data && !q.data.length) return null;
  const behind = (q.data ?? []).filter((g) => g.status === "behind").length;
  return (
    <DashCard id="today-goals" title="Division goals" icon={Target} to="/leadership#goals" action={behind ? <Badge variant="attention">{behind} behind</Badge> : undefined}>
      {q.isError ? <QueryError onRetry={() => q.refetch()} /> : !q.data ? <Skeleton className="h-12" /> : <GoalsList goals={q.data} />}
    </DashCard>
  );
}
