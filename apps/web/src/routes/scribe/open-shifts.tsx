/**
 * Owned by workstream: Open shifts, requests and WhatsApp.
 * Scribe view: Open Shifts at Sites they're trained for (request or claim), and Drop Requests for their own Shifts.
 */
import { CalendarCheck, Inbox, Zap } from "lucide-react";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { formatShiftWhen, type MyShiftRequest, type OpenShiftView } from "@scribe-ops/shared";
import { PageHeader, SectionHeader } from "@/components/placeholder-page";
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
        <PageHeader title="Open Shifts" description="Shifts at your sites that need a scribe. Request one, or claim it if it says First to claim." />
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {open.isPending && <Skeleton className="m-4 h-6" />}
            {open.isError && <QueryError message="Couldn't load Open Shifts." onRetry={() => open.refetch()} />}
            {open.data?.length === 0 && (
              <EmptyState icon={Inbox} title="No Open Shifts at your sites right now">
                New ones show up here as soon as they open.
              </EmptyState>
            )}
            {open.data?.map((s) => <Row key={s.id} shift={s} request={myReq.get(s.id)} actions={actions} />)}
          </CardContent>
        </Card>
      </section>

      <section className="space-y-3" aria-labelledby="drop-heading">
        <SectionHeader id="drop-heading" title="Can't make a shift?" description="Ask to drop it. On the day of the shift, this counts as a call-out." />
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {droppable.isPending && <Skeleton className="m-4 h-6" />}
            {droppable.data?.length === 0 && <EmptyState icon={CalendarCheck} title="You have no upcoming shifts" />}
            {droppable.data?.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="font-medium tabular-nums">{formatShiftWhen(s)}</div>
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
  const toast = useToast();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 font-medium tabular-nums">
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
        <Button
          size="sm"
          loading={actions.claim.isPending && actions.claim.variables === s.id}
          onClick={() => actions.claim.mutate(s.id, { onSuccess: () => toast("Shift claimed. It's on My Shifts now.") })}
        >
          Claim shift
        </Button>
      ) : request?.status === "pending" ? (
        <div className="flex items-center gap-2">
          <Badge variant="info">Requested</Badge>
          <Button size="sm" variant="ghost" loading={actions.withdrawRequest.isPending && actions.withdrawRequest.variables === request.id} onClick={() => actions.withdrawRequest.mutate(request.id)}>
            Withdraw
          </Button>
        </div>
      ) : request?.status === "denied" ? (
        <Badge variant="secondary" title="Your admin gave this shift to someone else">Not picked</Badge>
      ) : (
        <Button
          size="sm"
          variant="outline"
          loading={actions.request.isPending && actions.request.variables === s.id}
          onClick={() => actions.request.mutate(s.id, { onSuccess: () => toast("Requested. Your admin picks who gets it.") })}
        >
          Request shift
        </Button>
      )}
    </div>
  );
}
