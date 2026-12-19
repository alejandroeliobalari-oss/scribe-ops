/**
 * Open shifts beside the Calendar, so a manager sees the schedule and what still needs a scribe
 * at once. Lists the same shifts as the Open Shifts board (no scribe, or posted for pickup),
 * narrowed to the calendar's dates and site/provider filters, with the quick fill actions:
 * assign a scribe, Suggest (Smart assign), and approve or decline Shift Requests. Hovering or
 * focusing a row highlights its shift on the calendar; "Show" jumps the calendar to it.
 * Announcing, Fill Mode, bonuses and older drop requests stay on the full board.
 */
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { CheckCircle2, ChevronDown, ChevronRight, Crosshair, ExternalLink, Megaphone, UserCheck, X } from "lucide-react";
import { FILL_MODE_HINT, FILL_MODE_LABEL, type CalendarLookups, type OpenShiftView, type ShiftRequestView } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { QueryError } from "@/components/empty-state";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useToast } from "@/components/toast";
import { ShiftWarnings } from "@/features/shifts/warnings";
import { ShiftPerks } from "@/features/shifts/perks";
import { SmartAssignButton } from "@/features/open-shifts/smart-assign";
import { errorMessage, useOpenShiftActions, useOpenShifts, useShiftRequests } from "@/features/open-shifts/api";
import { cn } from "@/lib/utils";
import { formatDay, formatRange, shiftDate } from "./lib";
import { ScribeOptions, useArmedPicker } from "./parts";

export type OpenScope = "view" | "all";

/** Open and posted shift ids → a short label for the calendar chips ("Posted"). */
export function usePostedLabels(open: OpenShiftView[] | undefined) {
  return useMemo(() => {
    const m = new Map<string, string>();
    for (const s of open ?? []) if (s.postedBy) m.set(s.id, s.forTimeOff ? "Needs cover" : "Posted");
    return m;
  }, [open]);
}

export function OpenShiftsPanel({
  from,
  to,
  filters,
  scope,
  onScope,
  lookups,
  onHighlight,
  onShow,
  onClose,
  className,
}: {
  from: string;
  to: string;
  filters: { siteId?: string; providerId?: string };
  scope: OpenScope;
  onScope: (s: OpenScope) => void;
  lookups: CalendarLookups;
  onHighlight: (id: string | null) => void;
  /** Move the calendar to this shift's day and point at it. */
  onShow: (s: OpenShiftView) => void;
  onClose: () => void;
  className?: string;
}) {
  const open = useOpenShifts();
  const requests = useShiftRequests();
  const actions = useOpenShiftActions();
  const toast = useToast();

  const byShift = useMemo(() => {
    const m = new Map<string, ShiftRequestView[]>();
    for (const r of requests.data ?? []) m.set(r.shiftId, [...(m.get(r.shiftId) ?? []), r]);
    return m;
  }, [requests.data]);

  const matching = (open.data ?? []).filter(
    (s) => (!filters.siteId || s.siteId === filters.siteId) && (!filters.providerId || s.providerId === filters.providerId),
  );
  const inView = matching.filter((s) => {
    const d = shiftDate(s);
    return d >= from && d <= to;
  });
  const list = scope === "view" ? inView : matching;
  const days = useMemo(() => {
    const m = new Map<string, OpenShiftView[]>();
    for (const s of [...list].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
      const d = shiftDate(s);
      m.set(d, [...(m.get(d) ?? []), s]);
    }
    return [...m];
  }, [list]);
  const withRequests = list.filter((s) => (byShift.get(s.id)?.length ?? 0) > 0).length;

  const error =
    errorMessage(actions.approveRequest.error) ?? errorMessage(actions.denyRequest.error) ?? errorMessage(actions.assign.error);

  return (
    // The page wraps this in the "Open shifts" landmark (one per page, LOO11), so it's a plain box here.
    <div
      className={cn("bg-card flex min-h-0 flex-col overflow-hidden rounded-card border", className)}
      onMouseLeave={() => onHighlight(null)}
    >
      <header className="space-y-2 border-b px-3 py-2.5">
        <div className="flex items-center gap-stack">
          <h2 id="open-shifts-panel-title" className="text-title-card font-semibold">
            Open shifts
          </h2>
          {open.data && (
            <Badge variant={list.length ? "warning" : "success"} className="tabular-nums">
              {list.length}
            </Badge>
          )}
          <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label="Hide open shifts" title="Hide open shifts" onClick={onClose}>
            <X />
          </Button>
        </div>
        <div className="flex items-center justify-between gap-stack">
          <ToggleGroup aria-label="Which open shifts">
            <ToggleGroupItem className="px-2 text-xs" pressed={scope === "view"} onClick={() => onScope("view")}>
              On calendar{open.data ? ` (${inView.length})` : ""}
            </ToggleGroupItem>
            <ToggleGroupItem className="px-2 text-xs" pressed={scope === "all"} onClick={() => onScope("all")}>
              All upcoming{open.data ? ` (${matching.length})` : ""}
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
        {withRequests > 0 && (
          <p className="text-info-foreground text-xs">
            {withRequests} {withRequests === 1 ? "shift has" : "shifts have"} scribe requests waiting
          </p>
        )}
      </header>

      {error && <p className="text-destructive border-b px-3 py-2 text-xs" role="alert">{error}</p>}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {open.isPending && (
          <div className="space-y-2 p-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        )}
        {open.isError && <QueryError message="Couldn't load open shifts." onRetry={() => open.refetch()} />}
        {open.data && list.length === 0 && (
          <div className="flex flex-col items-center gap-inner px-4 py-8 text-center">
            <CheckCircle2 className="text-success size-6" aria-hidden />
            <p className="text-sm font-medium">{scope === "view" ? "No open shifts on these dates" : "Every shift has a scribe"}</p>
            {scope === "view" && matching.length > 0 && (
              <Button variant="link" size="sm" className="h-auto p-0" onClick={() => onScope("all")}>
                See {matching.length} later {matching.length === 1 ? "shift" : "shifts"}
              </Button>
            )}
          </div>
        )}
        {days.map(([day, shifts]) => (
          <section key={day} aria-label={formatDay(day, { weekday: "long", month: "long", day: "numeric" })}>
            <h3 className="bg-muted/60 text-muted-foreground sticky top-0 z-sticky border-b px-3 py-1 text-xs font-semibold backdrop-blur">
              {formatDay(day, { weekday: "short", month: "short", day: "numeric" })}
            </h3>
            <ul className="divide-y border-b last:border-b-0">
              {shifts.map((s) => (
                <PanelRow
                  key={s.id}
                  shift={s}
                  requests={byShift.get(s.id) ?? []}
                  scribes={lookups.scribes}
                  actions={actions}
                  toast={toast}
                  onHighlight={onHighlight}
                  onShow={() => onShow(s)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>

      <footer className="flex items-center justify-between gap-stack border-t px-3 py-2">
        <Button variant="ghost" size="sm" asChild>
          <Link to={list.length ? `/open-shifts?announce=${list.map((s) => s.id).join(",")}` : "/open-shifts"}>
            <Megaphone /> Announce
          </Link>
        </Button>
        <Button variant="ghost" size="sm" asChild>
          <Link to="/open-shifts">
            Full board <ExternalLink />
          </Link>
        </Button>
      </footer>
    </div>
  );
}

function PanelRow({
  shift: s,
  requests,
  scribes,
  actions,
  toast,
  onHighlight,
  onShow,
}: {
  shift: OpenShiftView;
  requests: ShiftRequestView[];
  scribes: CalendarLookups["scribes"];
  actions: ReturnType<typeof useOpenShiftActions>;
  toast: ReturnType<typeof useToast>;
  onHighlight: (id: string | null) => void;
  onShow: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const picker = useArmedPicker();
  const title = `${formatDay(shiftDate(s))} ${formatRange(s)} · ${s.providerName}`;
  return (
    <li
      className="hover:bg-accent/40 focus-within:bg-accent/40 space-y-1.5 px-3 py-row transition-colors"
      onMouseEnter={() => onHighlight(s.id)}
      onFocus={() => onHighlight(s.id)}
    >
      <div className="flex items-start gap-stack">
        <span className={cn("mt-1 size-2 shrink-0 rounded-pill", s.postedBy ? "bg-info" : "bg-warning")} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium tabular-nums">{formatRange(s)}</div>
          <div className="text-muted-foreground truncate text-xs">
            {s.providerName} · {s.siteName}
          </div>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={`Show ${title} on the calendar`} title="Show on calendar" onClick={onShow}>
          <Crosshair />
        </Button>
      </div>
      <div className="flex flex-wrap gap-inner pl-4">
        {s.postedBy ? (
          <Badge variant="info">{s.forTimeOff ? `Time off for ${s.postedBy.name}` : `Posted by ${s.postedBy.name}`}</Badge>
        ) : (
          <Badge variant="outline" title={`${FILL_MODE_HINT[s.fillMode]} Change the fill mode on Open shifts.`}>
            {FILL_MODE_LABEL[s.fillMode]}
          </Badge>
        )}
        {s.coverageOwner && (
          <Badge variant="outline" title="Advance time off: this person finds coverage">
            <UserCheck /> {s.coverageOwner}
          </Badge>
        )}
        <ShiftPerks s={s} personalFrom={s.postedBy?.name} />
      </div>
      <div className="flex items-center gap-inner pl-4">
        <NativeSelect
          className="h-8 min-w-0 flex-1 text-xs"
          aria-label={`Assign a scribe to ${title}`}
          value=""
          disabled={actions.assign.isPending || scribes.length === 0}
          {...picker.arm}
          onChange={(e) => {
            const scribeId = e.target.value;
            const name = scribes.find((x) => x.id === scribeId)?.name ?? "the scribe";
            if (scribeId) actions.assign.mutate({ shiftId: s.id, scribeId }, { onSuccess: () => toast(`Assigned to ${name}.`) });
          }}
        >
          <NativeSelectOption value="">Choose a scribe</NativeSelectOption>
          {picker.armed && <ScribeOptions scribes={scribes.filter((x) => x.id !== s.postedBy?.scribeId)} siteId={s.siteId} />}
        </NativeSelect>
        <SmartAssignButton shiftId={s.id} title={title} />
      </div>
      {requests.length > 0 && (
        <div className="pl-4">
          <button
            type="button"
            className="text-info-foreground -mx-1 inline-flex min-h-6 items-center gap-inner rounded-control px-1 text-xs font-medium"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            {requests.length} {requests.length === 1 ? "request" : "requests"}
          </button>
          {expanded && (
            <ul className="mt-1 space-y-1" aria-label="Shift requests">
              {requests.map((r) => (
                <li key={r.id} className="bg-muted/50 rounded-control px-2 py-1.5 text-xs">
                  <div className="flex items-center gap-inner">
                    <span className="min-w-0 flex-1 truncate font-medium">{r.scribeName}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      loading={actions.denyRequest.isPending && actions.denyRequest.variables === r.id}
                      onClick={() => actions.denyRequest.mutate(r.id)}
                    >
                      Decline
                    </Button>
                    <Button
                      size="sm"
                      className="h-7 px-2 text-xs"
                      loading={actions.approveRequest.isPending && actions.approveRequest.variables === r.id}
                      onClick={() => actions.approveRequest.mutate(r.id, { onSuccess: () => toast(`Assigned to ${r.scribeName}.`) })}
                    >
                      Assign
                    </Button>
                  </div>
                  <ShiftWarnings warnings={r.warnings} className="mt-1" />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}
