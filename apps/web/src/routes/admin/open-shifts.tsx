/**
 * Owned by workstream: Open shifts, requests and WhatsApp.
 * Admin Open Shifts board: Time-Off (Drop) Requests to decide, Open Shifts with Fill Mode,
 * Shifts that Scribes Posted for pickup, the Shift Requests on both, a quick "Assign scribe"
 * picker, and the WhatsApp Announcement composer. Scribes act in the scribe portal.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Megaphone, PhoneOff } from "lucide-react";
import { FILL_MODE_LABEL, FILL_MODES, formatShiftWhen, type CalendarLookups, type FillMode, type OpenShiftView, type ShiftRequestView } from "@scribe-ops/shared";
import { PageHeader, SectionHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { timeAgo } from "@/components/assistant/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useLookups } from "@/features/calendar/lib";
import { ScribeOptions } from "@/features/calendar/parts";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { AnnouncementComposer } from "@/features/open-shifts/announcement-composer";
import { errorMessage, useDropRequests, useOpenShiftActions, useOpenShifts, useShiftRequests } from "@/features/open-shifts/api";

export function AdminOpenShiftsPage() {
  const open = useOpenShifts();
  const requests = useShiftRequests();
  const drops = useDropRequests();
  const actions = useOpenShiftActions();
  const lookups = useLookups();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [composing, setComposing] = useState(false);
  const composer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (composing) composer.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [composing]);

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
    errorMessage(actions.assign.error) ??
    errorMessage(actions.setFillMode.error);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Open Shifts"
        description="Shifts with no scribe, and shifts scribes posted for someone else to take. Pick who gets each one, or let scribes ask in the portal."
        actions={
          <>
            {shifts.length > 0 && chosen.length === 0 && (
              <span className="text-muted-foreground hidden text-xs lg:inline">Tick shifts to announce them</span>
            )}
            <Button disabled={chosen.length === 0} onClick={() => setComposing(true)}>
              <Megaphone /> Announce{chosen.length ? ` ${chosen.length}` : ""} on WhatsApp
            </Button>
          </>
        }
      />

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {composing && chosen.length > 0 && (
        <div ref={composer} className="scroll-mt-20">
          <AnnouncementComposer shifts={chosen} onClose={() => setComposing(false)} />
        </div>
      )}

      {(drops.data?.length ?? 0) > 0 && (
        <section className="space-y-2">
          <SectionHeader title="Time-off requests" description="Scribes asking to come off a shift. Approving opens the shift." />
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
                    <Button
                      size="sm"
                      variant="outline"
                      loading={actions.denyDrop.isPending && actions.denyDrop.variables === d.id}
                      onClick={() => actions.denyDrop.mutate(d.id, { onSuccess: () => toast(`Time off denied. ${d.scribeName} keeps the shift.`) })}
                    >
                      Deny
                    </Button>
                    <Button
                      size="sm"
                      loading={actions.approveDrop.isPending && actions.approveDrop.variables === d.id}
                      onClick={() => actions.approveDrop.mutate(d.id, { onSuccess: () => toast("Approved. The shift is now open.") })}
                    >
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
        <div className="flex flex-wrap items-end justify-between gap-2">
          <SectionHeader title="Shifts to fill" />
          {shifts.length > 1 && (
            <label className="text-muted-foreground flex items-center gap-2 text-sm">
              <Checkbox
                checked={allChosen}
                onChange={() => setSelected(allChosen ? new Set() : new Set(shifts.map((s) => s.id)))}
              />
              Select all
            </label>
          )}
        </div>
        <Card className="py-0">
          <CardContent className="divide-y px-0">
            {open.isPending && <Skeleton className="m-4 h-6" />}
            {open.isError && <QueryError message="Couldn't load Open Shifts." onRetry={() => open.refetch()} />}
            {open.data?.length === 0 && (
              <EmptyState icon={CheckCircle2} title="Every shift has a scribe">
                Shifts show up here when they have no scribe, or when a scribe posts one for pickup.
              </EmptyState>
            )}
            {shifts.map((s) => (
              <OpenShiftRow
                key={s.id}
                shift={s}
                requests={byShift.get(s.id) ?? []}
                scribes={lookups.data?.scribes ?? []}
                selected={selected.has(s.id)}
                onToggle={() => toggle(s.id)}
                actions={actions}
                toast={toast}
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
  scribes,
  selected,
  onToggle,
  actions,
  toast,
}: {
  shift: OpenShiftView;
  requests: ShiftRequestView[];
  scribes: CalendarLookups["scribes"];
  selected: boolean;
  onToggle: () => void;
  actions: ReturnType<typeof useOpenShiftActions>;
  toast: ReturnType<typeof useToast>;
}) {
  return (
    <div className={cn("px-4 py-3 transition-colors", selected && "bg-primary/5")}>
      <div className="flex flex-wrap items-center gap-3">
        <Checkbox checked={selected} onChange={onToggle} aria-label={`Include ${formatShiftWhen(s)} in announcement`} />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{formatShiftWhen(s)}</div>
          <div className="text-muted-foreground text-xs">
            {s.providerName} · {s.siteName}
          </div>
        </div>
        {s.postedBy && <Badge variant="warning">Posted by {s.postedBy.name}</Badge>}
        {(s.postedBy || s.fillMode === "request") &&
          (requests.length ? (
            <Badge variant="info">
              {requests.length} {requests.length === 1 ? "request" : "requests"}
            </Badge>
          ) : (
            <span className="text-muted-foreground text-xs">No requests yet</span>
          ))}
        {!s.postedBy && (
          <NativeSelect
            aria-label={`Fill Mode for ${formatShiftWhen(s)}`}
            title="Fill Mode"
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
        )}
        <NativeSelect
          aria-label={`Assign a scribe to ${formatShiftWhen(s)}`}
          value=""
          disabled={actions.assign.isPending || scribes.length === 0}
          onChange={(e) => {
            const scribeId = e.target.value;
            const name = scribes.find((x) => x.id === scribeId)?.name ?? "the scribe";
            if (scribeId) actions.assign.mutate({ shiftId: s.id, scribeId }, { onSuccess: () => toast(`Assigned to ${name}`) });
          }}
        >
          <NativeSelectOption value="">Assign scribe…</NativeSelectOption>
          <ScribeOptions scribes={scribes.filter((x) => x.id !== s.postedBy?.scribeId)} siteId={s.siteId} />
        </NativeSelect>
      </div>
      {s.postedBy && (
        <p className="text-muted-foreground mt-1 text-xs sm:ml-7">{s.postedBy.name} keeps this shift until you give it to someone else.</p>
      )}
      {!s.postedBy && s.fillMode === "first_claim" && (
        <p className="text-muted-foreground mt-1 text-xs sm:ml-7">The first scribe to claim it in the portal gets it.</p>
      )}
      {requests.length > 0 && (
        <ul className="mt-2 space-y-1.5 sm:ml-7" aria-label="Shift Requests">
          {requests.map((r) => (
            <li key={r.id} className="bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded-md px-3 py-1.5 text-sm">
              <span>
                <span className="font-medium">{r.scribeName}</span>
                <span className="text-muted-foreground ml-2 text-xs" title={new Date(r.createdAt).toLocaleString()}>
                  asked {timeAgo(r.createdAt)}
                </span>
                <ShiftWarnings warnings={r.warnings} className="mt-1" />
              </span>
              <span className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  loading={actions.denyRequest.isPending && actions.denyRequest.variables === r.id}
                  onClick={() => actions.denyRequest.mutate(r.id)}
                >
                  Decline
                </Button>
                <Button
                  size="sm"
                  loading={actions.approveRequest.isPending && actions.approveRequest.variables === r.id}
                  onClick={() => actions.approveRequest.mutate(r.id, { onSuccess: () => toast(`Assigned to ${r.scribeName}`) })}
                >
                  Assign {r.scribeName.split(" ")[0]}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
