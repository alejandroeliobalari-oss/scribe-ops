/**
 * Owned by workstream: Open shifts, requests and WhatsApp.
 * Admin Open Shifts board: older per-shift Drop Requests to decide, Open Shifts with Fill Mode,
 * Shifts that Scribes Posted for pickup, the Shift Requests on both, and the WhatsApp Announcement
 * composer. Scribes act in the scribe portal. Round 3 (W5): the same action row as Coverage
 * (shift-actions.tsx, FIL2), actions stacked under the shift on phones (PHO1), labelled selects
 * (CVG8), "Assigned to Drew · Undo" after an assign (CVG9) and a "What happened" timeline (FIL8).
 * Issue #60 (Ale, 2026-12-19): no longer its own page. It is the "Open shifts" tab on Coverage
 * (/coverage#open-shifts); /open-shifts redirects there, keeping ?announce= links working.
 */
import { useRevealMore } from "@/lib/long-list";
import { RevealMore } from "@/components/reveal-more";
import { ChangedMark, ChangedProvider, ChangesSince } from "@/features/follow-up/changes";
import { useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useSearchParams } from "react-router";
import { CheckCircle2, Megaphone, PhoneOff, UserCheck } from "lucide-react";
import { FILL_MODE_HINT, formatShiftWhen, type CalendarLookups, type OpenShiftView, type ShiftRequestView } from "@scribe-ops/shared";
import { SectionHeader } from "@/components/placeholder-page";
import { EmptyState, QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { hasPerks, PostNote, ShiftPerks } from "@/features/shifts/perks";
import { timeAgo } from "@/components/assistant/api";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { useLookups } from "@/features/calendar/lib";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { AnnouncementComposer } from "@/features/open-shifts/announcement-composer";
import { useAnnounceFromLink } from "@/features/notifications/announcement-extras";
import { AssignedRow, keepRecent, ShiftActions, ShiftTimeline, useRecentAssignments, type RecentAssignment } from "@/features/open-shifts/shift-actions";
import { OpenReasonSelect, PartBadge, WaitlistBadge } from "@/features/open-shifts/shift-tools";
import { errorMessage, useDropRequests, useOpenShiftActions, useOpenShifts, useShiftRequests } from "@/features/open-shifts/api";
import { Peek } from "@/features/ease/peek-card";

/** The Open shifts tab on Coverage (issue #60). */
export function OpenShiftsTab() {
  return (
    <ChangedProvider page="open_shifts">
      <OpenShifts />
    </ChangedProvider>
  );
}

/** Old address: /open-shifts?announce=… opens the tab with the same query. */
export function OpenShiftsRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/coverage${search}#open-shifts`} replace />;
}

function OpenShifts() {
  const open = useOpenShifts();
  const requests = useShiftRequests();
  const drops = useDropRequests();
  const actions = useOpenShiftActions();
  const lookups = useLookups();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [composing, setComposing] = useState(false);
  const composer = useRef<HTMLDivElement>(null);
  // /open-shifts?announce=<shiftId> (from Coverage or a call-out notice): pre-select it and open the composer.
  const [params, setParams] = useSearchParams();
  const announce = params.get("announce");
  useEffect(() => {
    if (!announce || !open.data) return;
    if (open.data.some((s) => s.id === announce)) {
      setSelected(new Set([announce]));
      setComposing(true);
    }
    setParams({}, { replace: true });
  }, [announce, open.data, setParams]);
  useEffect(() => {
    if (composing) composer.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [composing]);

  const recent = useRecentAssignments();
  const seen = useRef(new Map<string, OpenShiftView>());
  const live = open.data ?? [];
  // Rows just assigned stay in place, as "Assigned to Drew · Undo", for a few seconds (CVG9).
  const shifts = useMemo(() => keepRecent(live, seen.current, recent.recent), [live, recent.recent]);
  // A send-later reminder links here with ?announce=ids (workstream 6).
  const openIds = useMemo(() => live.map((s) => s.id), [live]);
  const reveal = useRevealMore(shifts.length);
  useAnnounceFromLink(openIds, setSelected, () => setComposing(true));
  const byShift = useMemo(() => {
    const m = new Map<string, ShiftRequestView[]>();
    for (const r of requests.data ?? []) m.set(r.shiftId, [...(m.get(r.shiftId) ?? []), r]);
    return m;
  }, [requests.data]);
  // Drop the selection of shifts that were filled meanwhile.
  const chosen = live.filter((s) => selected.has(s.id));
  const allChosen = live.length > 0 && chosen.length === live.length;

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
    errorMessage(recent.assign.error) ??
    errorMessage(actions.setFillMode.error);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-stack">
        <p className="text-muted-foreground max-w-prose text-sm">Pick who gets each open or posted shift, decide scribes' requests, or announce shifts on WhatsApp.</p>
          <div className="flex flex-col items-start gap-inner sm:items-end">
            <Button disabled={chosen.length === 0} onClick={() => setComposing(true)} aria-describedby="announce-hint">
              <Megaphone /> Announce{chosen.length ? ` ${chosen.length}` : ""} on WhatsApp
            </Button>
            {live.length > 0 && chosen.length === 0 && (
              <span id="announce-hint" className="text-muted-foreground text-xs">
                Tick shifts to announce them
              </span>
            )}
          </div>
      </div>
      <ChangesSince />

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
          <SectionHeader title="Older time-off requests" description="Sent before time off requests moved to the Time off page. Approving opens the shift." />
          <Card className="max-w-row py-0">
            <CardContent className="divide-y px-0">
              {drops.data?.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-stack px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-stack font-medium">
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
                  <div className="flex gap-stack">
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
        <div className="flex flex-wrap items-end justify-between gap-stack">
          <SectionHeader title="Shifts to fill" />
          {live.length > 1 && (
            <label className="text-muted-foreground flex min-h-11 items-center gap-stack text-sm">
              <Checkbox
                checked={allChosen}
                onChange={() => setSelected(allChosen ? new Set() : new Set(live.map((s) => s.id)))}
              />
              Select all
            </label>
          )}
        </div>
        <Card className="max-w-row py-0">
          <CardContent className="divide-y px-0">
            {open.isPending && <Skeleton className="m-4 h-6" />}
            {open.isError && <QueryError message="Couldn't load open shifts." onRetry={() => open.refetch()} />}
            {open.data?.length === 0 && (
              <EmptyState icon={CheckCircle2} title="Every shift has a scribe">
                Shifts show up here when they have no scribe, or when a scribe posts one for pickup.
              </EmptyState>
            )}
            {shifts.slice(0, reveal.shown).map((s) => {
              const r = recent.recent.get(s.id);
              if (r) return <AssignedRow key={s.id} a={r} label={formatShiftWhen(s)} onUndo={() => recent.undo(r)} />;
              return (
                <OpenShiftRow
                  key={s.id}
                  shift={s}
                  requests={byShift.get(s.id) ?? []}
                  scribes={lookups.data?.scribes ?? []}
                  selected={selected.has(s.id)}
                  onToggle={() => toggle(s.id)}
                  onAnnounce={() => {
                    setSelected(new Set([s.id]));
                    setComposing(true);
                  }}
                  actions={actions}
                  toast={toast}
                  assigning={recent.assign.isPending && recent.assign.variables?.shiftId === s.id}
                  onAssign={(scribeId, name) => void recent.run(s.id, scribeId, name, s.postedBy?.scribeId ?? null)}
                  onAssigned={(a) => recent.add(a)}
                />
              );
            })}
            <RevealMore reveal={reveal} total={shifts.length} noun="open shifts" />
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
  onAnnounce,
  actions,
  toast,
  assigning,
  onAssign,
  onAssigned,
}: {
  shift: OpenShiftView;
  requests: ShiftRequestView[];
  scribes: CalendarLookups["scribes"];
  selected: boolean;
  onToggle: () => void;
  onAnnounce: () => void;
  actions: ReturnType<typeof useOpenShiftActions>;
  toast: ReturnType<typeof useToast>;
  assigning: boolean;
  onAssign: (scribeId: string, name: string) => void;
  onAssigned: (a: RecentAssignment) => void;
}) {
  const when = formatShiftWhen(s);
  const steps = [
    ...(s.openedAt ? [{ at: s.openedAt, text: s.postedBy ? `Posted by ${s.postedBy.name}` : "Opened" }] : []),
    ...requests.map((r) => ({ at: r.createdAt, text: `Requested by ${r.scribeName}` })),
  ];
  return (
    <div className={cn("flex gap-stack px-4 py-3 transition-colors", selected && "selected")}>
      <Checkbox className="mt-0.5" checked={selected} onChange={onToggle} aria-label={`Include ${when} in announcement`} />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-stack font-medium">
            {when}
            {s.postedBy && <Badge variant="open">{s.forTimeOff ? `Time off for ${s.postedBy.name}` : `Posted by ${s.postedBy.name}`}</Badge>}
            {((s.postedBy && !s.forTimeOff) || (!s.postedBy && s.fillMode === "request")) &&
              (requests.length ? <Badge variant="requested">{requests.length} {requests.length === 1 ? "request" : "requests"}</Badge> : <span className="text-muted-foreground text-xs font-normal">No requests yet</span>)}
            <ChangedMark id={s.id} ids={requests.map((r) => r.id)} />
          </div>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-1 text-xs">
            <Peek kind="provider" id={s.providerId} name={s.providerName} /> · <Peek kind="site" id={s.siteId} name={s.siteName} />
          </div>
          {(hasPerks(s) || s.coverageOwner || s.openReason || !!s.waitlist) && (
            <div className="mt-1 flex flex-wrap items-center gap-inner">
              <OpenReasonSelect shift={s} />
              <WaitlistBadge shift={s} />
              {s.coverageOwner && (
                <Badge variant="outline" title="Advance time off: this person finds coverage">
                  <UserCheck /> {s.coverageOwner} finding coverage
                </Badge>
              )}
              <ShiftPerks s={s} personalFrom={s.postedBy?.name} />
            </div>
          )}
          <PostNote note={s.postNote} />
          {s.postedBy && (
            <p className="text-muted-foreground mt-1 text-xs">
              {s.forTimeOff
                ? `${s.postedBy.name} is finding coverage for time off. The first scribe to take it in the portal gets it, no approval needed.`
                : `${s.postedBy.name} keeps this shift until you give it to someone else.`}
            </p>
          )}
          {!s.postedBy && s.fillMode === "first_claim" && <p className="text-muted-foreground mt-1 text-xs">{FILL_MODE_HINT.first_claim}</p>}
        </div>
        {requests.length > 0 && (
          <ul className="space-y-1.5" aria-label="Shift requests">
            {requests.map((r) => (
              <li key={r.id} className="bg-muted/50 flex flex-wrap items-center justify-between gap-stack rounded-control px-3 py-1.5 text-sm">
                <span>
                  <span className="font-medium">{r.scribeName}</span>
                  <span className="text-muted-foreground ml-2 text-xs" title={new Date(r.createdAt).toLocaleString()}>
                    asked {timeAgo(r.createdAt)}
                  </span>
                  <PartBadge request={r} timezone={s.siteTimezone} />
                  <ShiftWarnings warnings={r.warnings} className="mt-1" />
                </span>
                <span className="flex gap-inner">
                  <Button size="sm" variant="ghost" loading={actions.denyRequest.isPending && actions.denyRequest.variables === r.id} onClick={() => actions.denyRequest.mutate(r.id)}>
                    Decline
                  </Button>
                  <Button
                    size="sm"
                    loading={actions.approveRequest.isPending && actions.approveRequest.variables === r.id}
                    onClick={() =>
                      actions.approveRequest.mutate(r.id, {
                        onSuccess: () =>
                          r.part
                            ? toast(`Split: ${r.scribeName} has their part, the rest stays open.`)
                            : onAssigned({ shiftId: s.id, name: r.scribeName, undoTo: s.postedBy?.scribeId ?? null }),
                      })
                    }
                  >
                    {r.part ? "Approve part" : `Assign ${r.scribeName.split(" ")[0]}`}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <ShiftActions
          shift={{
            id: s.id,
            label: `${when} · ${s.providerName}`,
            siteId: s.siteId,
            incentiveCents: s.incentiveCents,
            incentiveNote: s.incentiveNote,
            precharted: s.precharted,
            fillMode: s.fillMode,
            postedByScribeId: s.postedBy?.scribeId ?? null,
          }}
          onAnnounce={onAnnounce}
          scribes={scribes}
          onFillMode={(fillMode) => actions.setFillMode.mutate({ id: s.id, fillMode })}
          fillModePending={actions.setFillMode.isPending}
          onAssign={onAssign}
          assigning={assigning}
        />
        <ShiftTimeline id={s.id} steps={steps} />
      </div>
    </div>
  );
}
