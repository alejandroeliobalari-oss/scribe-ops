/**
 * Owned by workstream: Open shifts, requests and WhatsApp.
 * Scribe view: Open Shifts at Sites they're trained for (request or claim), and Drop Requests for their own Shifts.
 */
import { Zap } from "lucide-react";
import { formatShiftWhen, type MyShiftRequest, type OpenShiftView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage, useMyDroppableShifts, useMyShiftRequests, useOpenShiftActions, useOpenShifts } from "@/features/open-shifts/api";
import { DropRequestControl } from "@/features/open-shifts/drop-request";

export function ScribeOpenShiftsPage() {
  const open = useOpenShifts();
  const mine = useMyShiftRequests();
  const droppable = useMyDroppableShifts();
  const actions = useOpenShiftActions();
  const myReq = new Map((mine.data ?? []).map((r) => [r.shiftId, r]));
  const error = errorMessage(actions.claim.error) ?? errorMessage(actions.request.error) ?? errorMessage(actions.withdrawRequest.error);

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <PageHeader title="Open Shifts" description="Shifts at your sites that need a scribe." />
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {open.isPending && <Skeleton className="m-4 h-6" />}
            {open.data?.length === 0 && <p className="text-muted-foreground p-4 text-sm">No open shifts at your sites right now.</p>}
            {open.data?.map((s) => <Row key={s.id} shift={s} request={myReq.get(s.id)} actions={actions} />)}
          </CardContent>
        </Card>
      </section>

      <section className="space-y-3">
        <PageHeader title="Can't make a shift?" description="Ask to drop it. On the day itself, this counts as a call-out." />
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {droppable.isPending && <Skeleton className="m-4 h-6" />}
            {droppable.data?.length === 0 && <p className="text-muted-foreground p-4 text-sm">You have no upcoming shifts.</p>}
            {droppable.data?.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                <div>
                  <div className="font-medium">{formatShiftWhen(s)}</div>
                  <div className="text-muted-foreground text-xs">
                    {s.providerName} · {s.siteName}
                  </div>
                </div>
                <DropRequestControl shiftId={s.id} pendingDropId={s.pendingDropId} />
              </div>
            ))}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

function Row({ shift: s, request, actions }: { shift: OpenShiftView; request?: MyShiftRequest; actions: ReturnType<typeof useOpenShiftActions> }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
      <div className="min-w-0">
        <div className="flex items-center gap-2 font-medium">
          {formatShiftWhen(s)}
          {s.fillMode === "first_claim" && (
            <Badge variant="secondary">
              <Zap /> First to claim
            </Badge>
          )}
        </div>
        <div className="text-muted-foreground text-xs">
          {s.providerName} · {s.siteName}
        </div>
      </div>
      {s.fillMode === "first_claim" ? (
        <Button size="sm" disabled={actions.claim.isPending} onClick={() => actions.claim.mutate(s.id)}>
          Claim shift
        </Button>
      ) : request?.status === "pending" ? (
        <div className="flex items-center gap-2">
          <Badge variant="outline">Requested</Badge>
          <Button size="sm" variant="ghost" disabled={actions.withdrawRequest.isPending} onClick={() => actions.withdrawRequest.mutate(request.id)}>
            Withdraw
          </Button>
        </div>
      ) : request?.status === "denied" ? (
        <Badge variant="secondary">Not picked</Badge>
      ) : (
        <Button size="sm" variant="outline" disabled={actions.request.isPending} onClick={() => actions.request.mutate(s.id)}>
          Request shift
        </Button>
      )}
    </div>
  );
}
