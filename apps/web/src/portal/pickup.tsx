/** Scribe portal: Open Shifts and other Scribes' Posted Shifts at my sites. */
import { GraduationCap, Inbox, Lock, Zap } from "lucide-react";
import { formatShiftWhen, type PortalPickup } from "@scribe-ops/shared";
import { formatDay } from "@/features/calendar/lib";
import { EmptyState, QueryError } from "@/components/empty-state";
import { PageHeader } from "@/components/placeholder-page";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { hasPerks, PostNote, ShiftPerks } from "@/features/shifts/perks";
import { useToast } from "@/components/toast";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { portalError, usePickups, usePortalActions } from "./api";

export function PickupPage() {
  const pickups = usePickups();
  const actions = usePortalActions();
  const error = portalError(actions.claim.error ?? actions.request.error ?? actions.withdrawRequest.error);
  return (
    <div className="space-y-4">
      <PageHeader title="Pick up shifts" description="Open shifts, and shifts other scribes posted for someone to take." />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Card className="py-0">
        <CardContent className="divide-y px-0">
          {pickups.isPending && <Skeleton className="m-4 h-6" />}
          {pickups.isError && <QueryError message="Couldn't load shifts." onRetry={() => pickups.refetch()} />}
          {pickups.data?.blocked === "in_training" && (
            <EmptyState icon={GraduationCap} title="You can pick up shifts once you start solo">
              {pickups.data.soloFrom ? `That's ${formatDay(pickups.data.soloFrom, { weekday: "long", month: "short", day: "numeric" })}.` : undefined}
            </EmptyState>
          )}
          {(pickups.data?.blocked === "on_probation" || pickups.data?.blocked === "inactive") && (
            <EmptyState icon={Lock} title="Picking up shifts is paused for you">
              Talk to your admin if you have questions.
            </EmptyState>
          )}
          {pickups.data && !pickups.data.blocked && pickups.data.shifts.length === 0 && (
            <EmptyState icon={Inbox} title="Nothing to pick up right now">
              New shifts show up here as soon as they open.
            </EmptyState>
          )}
          {pickups.data?.shifts.map((s) => <Row key={s.id} shift={s} actions={actions} />)}
        </CardContent>
      </Card>
    </div>
  );
}

function Row({ shift: s, actions }: { shift: PortalPickup; actions: ReturnType<typeof usePortalActions> }) {
  const toast = useToast();
  const req = s.myRequest;
  const conflict = s.warnings.some((w) => w.kind === "conflict");
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 font-medium tabular-nums">
          {formatShiftWhen(s)}
          {s.postedBy ? (
            s.forTimeOff ? (
              <Badge variant="warning">
                <Zap /> Covering for {s.postedBy.name}
              </Badge>
            ) : (
              <Badge variant="info">Posted by {s.postedBy.name}</Badge>
            )
          ) : (
            s.fillMode === "first_claim" && (
              <Badge variant="secondary">
                <Zap /> First to claim
              </Badge>
            )
          )}
        </div>
        <div className="text-muted-foreground text-xs">
          {s.providerName} · {s.siteName}
        </div>
        {hasPerks(s) && (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <ShiftPerks s={s} personalFrom={s.postedBy?.name} />
          </div>
        )}
        <PostNote note={s.postNote} />
        <ShiftWarnings warnings={s.warnings} className="mt-1.5" />
      </div>
      {s.fillMode === "first_claim" && (!s.postedBy || s.forTimeOff) ? (
        <Button
          size="sm"
          disabled={conflict}
          loading={actions.claim.isPending && actions.claim.variables === s.id}
          onClick={() => actions.claim.mutate(s.id, { onSuccess: () => toast("It's yours. Check your email for the confirmation.") })}
        >
          {s.forTimeOff ? "Take shift" : "Claim shift"}
        </Button>
      ) : req?.status === "pending" ? (
        <div className="flex items-center gap-2">
          <Badge variant="info">Requested</Badge>
          <Button size="sm" variant="ghost" loading={actions.withdrawRequest.isPending && actions.withdrawRequest.variables === req.id} onClick={() => actions.withdrawRequest.mutate(req.id)}>
            Withdraw
          </Button>
        </div>
      ) : req?.status === "denied" ? (
        <Badge variant="secondary" title="Your admin gave this shift to someone else">Not picked</Badge>
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={conflict}
          loading={actions.request.isPending && actions.request.variables === s.id}
          onClick={() => actions.request.mutate(s.id, { onSuccess: () => toast("Requested. You'll get an email if your admin gives it to you.") })}
        >
          Request shift
        </Button>
      )}
    </div>
  );
}
