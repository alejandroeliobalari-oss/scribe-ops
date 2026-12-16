/**
 * Owned by workstream: Open shifts, requests and WhatsApp.
 * "Ask to drop" control for one of the signed-in Scribe's Shifts. Reusable on My Shifts.
 */
import { useState } from "react";
import { NoPatientInfo } from "@/components/no-patient-info";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage, useOpenShiftActions } from "./api";

export function DropRequestControl({ shiftId, pendingDropId }: { shiftId: string; pendingDropId: string | null }) {
  const { askToDrop, withdrawDrop } = useOpenShiftActions();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");

  if (pendingDropId) {
    return (
      <div className="flex items-center gap-2">
        <Badge variant="warning">Drop requested</Badge>
        <Button size="sm" variant="ghost" disabled={withdrawDrop.isPending} onClick={() => withdrawDrop.mutate(pendingDropId)}>
          Withdraw
        </Button>
      </div>
    );
  }
  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        Ask to drop
      </Button>
    );
  }
  return (
    <form
      className="w-full space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        askToDrop.mutate(
          { shiftId, reason: reason.trim() || undefined },
          { onSuccess: () => (setOpen(false), setReason("")) },
        );
      }}
    >
      <NoPatientInfo />
      <Textarea
        aria-label="Reason (optional)"
        placeholder="Reason (optional), e.g. sick, family emergency"
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
      />
      {askToDrop.error && <p className="text-destructive text-sm">{errorMessage(askToDrop.error)}</p>}
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={askToDrop.isPending}>
          Send drop request
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">Your admin approves it before you're taken off the shift.</p>
    </form>
  );
}
