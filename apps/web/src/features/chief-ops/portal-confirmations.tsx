/**
 * Scribe portal: confirm my shifts (SEC3, docs/adr/0047). A card on My schedule lists the shifts in
 * the next few days not yet confirmed, with Confirm all; each shift row shows Confirmed or a Confirm
 * button. The 10 AM reminder has the same Confirm all as a one-tap button.
 */
import { CalendarCheck2, Check } from "lucide-react";
import { formatShiftWhen } from "@scribe-ops/shared";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { chiefOpsError, useConfirmShifts, usePortalConfirmations } from "./api";

export function ConfirmShiftsCard() {
  const q = usePortalConfirmations();
  const confirm = useConfirmShifts();
  const toast = useToast();
  const todo = (q.data?.shifts ?? []).filter((s) => !s.confirmedAt);
  if (!q.data?.on || !todo.length) return null;
  return (
    <Card id="confirm" className="scroll-mt-24" role="region" aria-labelledby="confirm-title">
      <CardHeader>
        <CardTitle className="flex items-center gap-stack">
          <CalendarCheck2 className="text-brand size-5" aria-hidden />
          <h2 id="confirm-title">Confirm your shifts</h2>
        </CardTitle>
        <CardDescription>
          {todo.length} shift{todo.length === 1 ? "" : "s"} in the next {q.data.daysAhead} days. Confirming tells your chief you'll be there. If one doesn't work, use Can't make it or post it instead.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="space-y-1 text-sm" aria-label="Shifts to confirm">
          {todo.slice(0, 6).map((s) => (
            <li key={s.id} className="tabular-nums">
              {formatShiftWhen({ startsAt: s.startsAt, endsAt: s.endsAt, siteTimezone: s.timezone })}
              <span className="text-muted-foreground"> · {s.providerName}</span>
            </li>
          ))}
          {todo.length > 6 && <li className="text-muted-foreground text-xs">and {todo.length - 6} more</li>}
        </ul>
        {confirm.error && <p className="text-destructive text-sm">{chiefOpsError(confirm.error)}</p>}
        <Button className="w-full sm:w-auto" loading={confirm.isPending} onClick={() => confirm.mutate(undefined, { onSuccess: (r) => toast(`Confirmed ${r.confirmed} shift${r.confirmed === 1 ? "" : "s"}. Thanks!`) })}>
          <Check /> Confirm all {todo.length}
        </Button>
      </CardContent>
    </Card>
  );
}

/** On a shift row: "Confirmed", or a small Confirm button while it's in the window. */
export function ConfirmChip({ shiftId }: { shiftId: string }) {
  const q = usePortalConfirmations();
  const confirm = useConfirmShifts();
  const toast = useToast();
  const row = q.data?.on ? q.data.shifts.find((s) => s.id === shiftId) : undefined;
  if (!row) return null;
  if (row.confirmedAt)
    return (
      <Badge variant="success">
        <Check /> Confirmed
      </Badge>
    );
  return (
    <Button size="sm" variant="outline" loading={confirm.isPending && confirm.variables?.includes(shiftId)} onClick={() => confirm.mutate([shiftId], { onSuccess: () => toast("Confirmed. Thanks!") })}>
      <Check /> Confirm
    </Button>
  );
}
