/**
 * Owned by workstream: Open shifts, requests and WhatsApp.
 * Admin Open Shifts board: Drop Requests to decide, Open Shifts with Fill Mode and Shift Requests,
 * and the WhatsApp Announcement composer.
 */
import { useMemo, useState } from "react";
import { Megaphone, PhoneOff } from "lucide-react";
import { FILL_MODE_LABEL, FILL_MODES, formatShiftWhen, type FillMode, type OpenShiftView, type ShiftRequestView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { AnnouncementComposer } from "@/features/open-shifts/announcement-composer";
import { errorMessage, useDropRequests, useOpenShiftActions, useOpenShifts, useShiftRequests } from "@/features/open-shifts/api";

export function AdminOpenShiftsPage() {
  const open = useOpenShifts();
  const requests = useShiftRequests();
  const drops = useDropRequests();
  const actions = useOpenShiftActions();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [composing, setComposing] = useState(false);

  const shifts = open.data ?? [];
  const byShift = useMemo(() => {
    const m = new Map<string, ShiftRequestView[]>();
    for (const r of requests.data ?? []) m.set(r.shiftId, [...(m.get(r.shiftId) ?? []), r]);
    return m;
  }, [requests.data]);
  // Drop the selection of shifts that were filled meanwhile.
  const chosen = shifts.filter((s) => selected.has(s.id));
  const allChosen = shifts.length > 0 && chosen.length === shifts.length;

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const error =
    errorMessage(actions.approveRequest.error) ??
    errorMessage(actions.approveDrop.error) ??
    errorMessage(actions.denyRequest.error) ??
    errorMessage(actions.denyDrop.error) ??
    errorMessage(actions.setFillMode.error);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Open Shifts"
        description="Shifts with no scribe. Pick who gets them, or let the first trained scribe claim them."
        actions={
          <Button disabled={chosen.length === 0} onClick={() => setComposing(true)}>
            <Megaphone /> Announce{chosen.length ? ` ${chosen.length}` : ""} on WhatsApp
          </Button>
        }
      />

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {composing && chosen.length > 0 && <AnnouncementComposer shifts={chosen} onClose={() => setComposing(false)} />}

      {(drops.data?.length ?? 0) > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Drop Requests</h2>
          <Card className="py-0">
            <CardContent className="divide-y px-0">
              {drops.data?.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 font-medium">
                      {d.scribeName}
                      {d.isCallOut && (
                        <Badge variant="warning">
                          <PhoneOff /> Same-day call-out
                        </Badge>
                      )}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {formatShiftWhen(d)} · {d.providerName} · {d.siteName}
                    </div>
                    {d.reason && <div className="mt-0.5 text-sm">“{d.reason}”</div>}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={actions.denyDrop.isPending} onClick={() => actions.denyDrop.mutate(d.id)}>
                      Deny
                    </Button>
                    <Button size="sm" disabled={actions.approveDrop.isPending} onClick={() => actions.approveDrop.mutate(d.id)}>
                      Approve and open shift
                    </Button>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </section>
      )}

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Open Shifts</h2>
          {shifts.length > 0 && (
            <label className="text-muted-foreground flex items-center gap-2 text-xs">
              <Checkbox
                checked={allChosen}
                onChange={() => setSelected(allChosen ? new Set() : new Set(shifts.map((s) => s.id)))}
              />
              Select all for announcement
            </label>
          )}
        </div>
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {open.isPending && <Skeleton className="m-4 h-6" />}
            {open.data?.length === 0 && <p className="text-muted-foreground p-4 text-sm">No open shifts. Every shift has a scribe.</p>}
            {shifts.map((s) => (
              <OpenShiftRow
                key={s.id}
                shift={s}
                requests={byShift.get(s.id) ?? []}
                selected={selected.has(s.id)}
                onToggle={() => toggle(s.id)}
                actions={actions}
              />
            ))}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

function OpenShiftRow({
  shift: s,
  requests,
  selected,
  onToggle,
  actions,
}: {
  shift: OpenShiftView;
  requests: ShiftRequestView[];
  selected: boolean;
  onToggle: () => void;
  actions: ReturnType<typeof useOpenShiftActions>;
}) {
  return (
    <div className="px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-3">
        <Checkbox checked={selected} onChange={onToggle} aria-label={`Include ${formatShiftWhen(s)} in announcement`} />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{formatShiftWhen(s)}</div>
          <div className="text-muted-foreground text-xs">
            {s.providerName} · {s.siteName}
          </div>
        </div>
        {s.fillMode === "request" && (
          <Badge variant={requests.length ? "default" : "outline"}>
            {requests.length} {requests.length === 1 ? "request" : "requests"}
          </Badge>
        )}
        <NativeSelect
          aria-label="Fill Mode"
          value={s.fillMode}
          disabled={actions.setFillMode.isPending}
          onChange={(e) => actions.setFillMode.mutate({ id: s.id, fillMode: e.target.value as FillMode })}
        >
          {FILL_MODES.map((m) => (
            <option key={m} value={m}>
              {FILL_MODE_LABEL[m]}
            </option>
          ))}
        </NativeSelect>
      </div>
      {requests.length > 0 && (
        <ul className="mt-2 ml-7 space-y-1.5">
          {requests.map((r) => (
            <li key={r.id} className="bg-muted/50 flex items-center justify-between gap-2 rounded-md px-3 py-1.5 text-sm">
              <span>
                {r.scribeName}
                <span className="text-muted-foreground ml-2 text-xs">requested {new Date(r.createdAt).toLocaleString()}</span>
              </span>
              <span className="flex gap-1.5">
                <Button size="sm" variant="ghost" disabled={actions.denyRequest.isPending} onClick={() => actions.denyRequest.mutate(r.id)}>
                  Decline
                </Button>
                <Button size="sm" disabled={actions.approveRequest.isPending} onClick={() => actions.approveRequest.mutate(r.id)}>
                  Assign
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {s.fillMode === "first_claim" && (
        <p className="text-muted-foreground mt-1 ml-7 text-xs">The first scribe trained for {s.siteName} to claim it gets it.</p>
      )}
    </div>
  );
}
