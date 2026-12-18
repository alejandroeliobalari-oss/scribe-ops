/**
 * Calendar: week, day and timeline views of every Shift, filters and saved filters, drag and
 * drop, select-and-bulk-edit, copy a day or week, holidays and closures, draft schedules and
 * publishing, a printable site week, Undo, and the Regular schedules tab. The Open shifts panel sits
 * beside the calendar so unfilled and posted shifts are visible while scheduling. Round two
 * (docs/adr/0025): day notes and the ops log on each day, the Planning tab (schedule health,
 * departures, suggested regular schedules, provider dates), the Year tab and keyboard shortcuts.
 * Owned by workstream 3: Calendar and scheduling.
 */
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { CalendarDays, CalendarOff, ChevronLeft, ChevronRight, ClipboardList, Copy, Grid3x3, Keyboard, MousePointerClick, PanelRight, Plus, Printer, Repeat, X } from "lucide-react";
import { addDays, snapshotOf, startOfWeek, type ShiftView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { cn } from "@/lib/utils";
import { patch, post } from "@/lib/api";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { errorMessage, formatDay, shiftDate, fromLocalFields, hours, toLocalFields, todayLocal, useLookups, useShifts } from "@/features/calendar/lib";
import { PatternsPanel } from "@/features/calendar/patterns";
import { ShiftDialog, type ShiftDialogState } from "@/features/calendar/shift-dialog";
import { DayView, TimelineView, WeekView, type ShiftActions, type TimelineGroup } from "@/features/calendar/views";
import { useClosures, useRefreshShifts } from "@/features/calendar/api";
import { UndoProvider, useUndo } from "@/features/calendar/undo";
import { PublishBar } from "@/features/calendar/publish";
import { ClosuresDialog, type ClosuresDialogState } from "@/features/calendar/closures";
import { BulkBar } from "@/features/calendar/bulk";
import { CopyDialog, type CopyDialogState } from "@/features/calendar/copy";
import { SavedViews } from "@/features/calendar/saved-views";
import { PrintSchedule } from "@/features/calendar/print";
import { OpenShiftsPanel, usePostedLabels, type OpenScope } from "@/features/calendar/open-shifts-panel";
import { useOpenShifts } from "@/features/open-shifts/api";
import { overlayFor, TimeOffStrip, useTimeOffOverlay } from "@/features/availability/calendar-overlay";
import { DayNotesDialog, DayNotesLine, useDayNotes } from "@/features/calendar/day-notes";
import { PlanningPanel } from "@/features/calendar/planning";
import { YearView } from "@/features/calendar/year-view";
import { ShortcutsDialog, finePointer } from "@/features/calendar/shortcuts";

type View = "week" | "day" | "timeline";

const PANEL_KEY = "roster.calendar.openShiftsPanel";
const SCOPE_KEY = "roster.calendar.openShiftsScope";
const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode: the choice just isn't remembered.
  }
};

export function CalendarPage() {
  return (
    <UndoProvider>
      <Calendar />
    </UndoProvider>
  );
}

function Calendar() {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const tab = tabParam === "patterns" || tabParam === "planning" || tabParam === "year" ? tabParam : "calendar";
  const view: View = params.get("view") === "day" ? "day" : params.get("view") === "timeline" ? "timeline" : "week";
  const group: TimelineGroup = params.get("by") === "scribe" ? "scribe" : "provider";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date")! : todayLocal();
  const filters = {
    siteId: params.get("site") ?? undefined,
    providerId: params.get("provider") ?? undefined,
    scribeId: params.get("scribe") ?? undefined,
  };
  const update = (next: Record<string, string | undefined>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  };

  const weekly = view !== "day";
  const from = weekly ? startOfWeek(date) : date;
  const to = weekly ? addDays(from, 6) : date;
  const lookups = useLookups();
  const shifts = useShifts(from, to, filters);
  const closures = useClosures(addDays(from, -1), addDays(to, 1));
  const timeOff = useTimeOffOverlay(from, to);
  const dayNotes = useDayNotes(from, to);
  const [notesDay, setNotesDay] = useState<string | null>(null);
  const [shortcuts, setShortcuts] = useState(false);
  const [dialog, setDialog] = useState<ShiftDialogState>(null);
  const [closuresDialog, setClosuresDialog] = useState<ClosuresDialogState>(null);
  const [copyDialog, setCopyDialog] = useState<CopyDialogState>(null);
  const [printing, setPrinting] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Open shifts panel: shown by default, remembered per browser.
  const [panel, setPanel] = useState(() => stored(PANEL_KEY) !== "0");
  const [scope, setScope] = useState<OpenScope>(() => (stored(SCOPE_KEY) === "all" ? "all" : "view"));
  const [hovered, setHovered] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const pointTimer = useRef<number>(undefined);
  const openShifts = useOpenShifts();
  // Links from Today, notifications and Ask Roster (?shift= or ?comments=) open that Shift once it's loaded.
  const linked = params.get("shift") ?? params.get("comments");
  useEffect(() => {
    if (!linked || !shifts.data) return;
    const s = shifts.data.find((x) => x.id === linked);
    if (s) setDialog({ mode: "edit", shift: s });
    const p = new URLSearchParams(params);
    p.delete("shift");
    p.delete("comments");
    setParams(p, { replace: true });
  }, [linked, shifts.data, params, setParams]);
  const posted = usePostedLabels(openShifts.data);
  const togglePanel = (on: boolean) => {
    setPanel(on);
    store(PANEL_KEY, on ? "1" : "0");
    if (!on) setHovered(null);
  };
  const filtered = !!(filters.siteId || filters.providerId || filters.scribeId);
  const toast = useToast();
  const offerUndo = useUndo();
  const refresh = useRefreshShifts();

  const list = shifts.data ?? [];
  const step = weekly ? 7 : 1;
  const busyAny = !!(dialog || closuresDialog || copyDialog || printing || notesDay || shortcuts);

  // Keyboard: T for today, arrow keys for previous/next, Esc leaves select mode. Ignored while typing or in a dialog.
  // On a computer also (SCH11): N new shift, W/D/L views, A assign the focused shift, O open only, S select, ? help.
  useEffect(() => {
    if (tab !== "calendar") return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || busyAny || t.closest("input, textarea, select, [contenteditable], dialog")) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (k === "t") update({ date: undefined });
      else if (k === "ArrowLeft") update({ date: addDays(date, -step) });
      else if (k === "ArrowRight") update({ date: addDays(date, step) });
      else if (k === "Escape" && selecting) stopSelecting();
      else if (!finePointer()) return;
      else if (k === "n") setDialog({ mode: "create", date });
      else if (k === "w") update({ view: undefined });
      else if (k === "d") update({ view: "day" });
      else if (k === "l") update({ view: "timeline" });
      else if (k === "o") update({ scribe: filters.scribeId === "open" ? undefined : "open" });
      else if (k === "s") (selecting ? stopSelecting() : setSelecting(true));
      else if (k === "?") setShortcuts(true);
      else if (k === "a") {
        const id = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-shift-id]")?.dataset.shiftId;
        const s = id ? find(id) : undefined;
        if (s) setDialog({ mode: "edit", shift: s });
        else toast("Tab to a shift first, then press A to assign it.");
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };
  const actions: ShiftActions = {
    onOpen: (s) => setDialog({ mode: "edit", shift: s }),
    selecting,
    selected,
    highlightId: pointed ?? hovered,
    posted,
    onToggle: (s) =>
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(s.id)) next.delete(s.id);
        else next.add(s.id);
        return next;
      }),
  };

  // "Show on calendar" from the panel: go to the shift's day, then scroll to it and point at it for a moment.
  useEffect(() => {
    if (!pointed) return;
    const el = document.querySelector<HTMLElement>(`[data-shift-id="${pointed}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
  }, [pointed, shifts.data]);
  useEffect(() => () => window.clearTimeout(pointTimer.current), []);
  const pointAt = (s: { id: string; startsAt: string; siteTimezone: string }) => {
    const d = shiftDate(s);
    const inRange = d >= from && d <= to;
    if (!inRange) update({ date: d });
    setPointed(s.id);
    window.clearTimeout(pointTimer.current);
    pointTimer.current = window.setTimeout(() => setPointed(null), 2500);
  };

  const find = (id: string) => list.find((s) => s.id === id);

  /** Drag and drop (SCH1): a new day keeps the Site-local times; a scribe row reassigns. */
  const moveShift = async (id: string, toDate: string, scribe?: { scribeId: string | null }) => {
    const s = find(id);
    if (!s || s.status === "cancelled") return;
    const f = toLocalFields(s, s.siteTimezone);
    const sameDay = f.date === toDate;
    const sameScribe = !scribe || scribe.scribeId === s.scribeId;
    if (sameDay && sameScribe) return;
    try {
      await patch(`/api/shifts/${s.id}`, {
        ...(sameDay ? {} : fromLocalFields({ ...f, date: toDate }, s.siteTimezone)),
        ...(sameScribe ? {} : { scribeId: scribe!.scribeId }),
      });
      const what = !sameScribe ? (scribe!.scribeId ? `given to ${lookups.data?.scribes.find((x) => x.id === scribe!.scribeId)?.name ?? "a scribe"}` : "opened") : `moved to ${formatDay(toDate, { weekday: "short", month: "short", day: "numeric" })}`;
      offerUndo(`${s.providerName}'s shift ${what}`, { restore: [snapshotOf(s)], removeIds: [] });
      refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };
  const moveToSite = async (id: string, siteId: string) => {
    const s = find(id);
    if (!s || s.siteId === siteId) return;
    try {
      const r = await post<{ changed: number; undo: { restore: never[]; removeIds: string[] } }>("/api/calendar/bulk", { shiftIds: [id], action: { type: "move_site", siteId } });
      offerUndo(`${s.providerName}'s shift moved to ${lookups.data?.sites.find((x) => x.id === siteId)?.name ?? "another site"}`, r.undo);
      refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  const active = list.filter((s) => s.status !== "cancelled");
  const open = active.filter((s) => s.status === "open").length;
  const drafts = active.filter((s) => s.draft).length;
  const totalHours = active.reduce((h, s) => h + hours(s), 0);
  const title = weekly
    ? `${formatDay(from, { month: "short", day: "numeric" })} – ${formatDay(to, { month: "short", day: "numeric", year: "numeric" })}`
    : formatDay(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const filterName = () => {
    const L = lookups.data;
    return [
      L?.sites.find((s) => s.id === filters.siteId)?.name,
      L?.providers.find((p) => p.id === filters.providerId)?.name,
      filters.scribeId === "open" ? "Open shifts" : L?.scribes.find((s) => s.id === filters.scribeId)?.name,
    ]
      .filter(Boolean)
      .join(", ");
  };

  return (
    <div className="space-y-4" data-wide={tab === "calendar" && panel ? "" : undefined}>
      <PageHeader
        title="Calendar"
        description="Every shift across your sites. Drag a shift to move it, or open it to change its scribe, times or notes."
        actions={
          <ToggleGroup aria-label="Show" className="max-w-full max-sm:[&_svg]:hidden">
            <ToggleGroupItem pressed={tab === "calendar"} onClick={() => update({ tab: undefined })}>
              <CalendarDays /> Shifts
            </ToggleGroupItem>
            <ToggleGroupItem pressed={tab === "patterns"} onClick={() => update({ tab: "patterns" })}>
              <Repeat /> Regular schedules
            </ToggleGroupItem>
            <ToggleGroupItem pressed={tab === "planning"} onClick={() => update({ tab: "planning" })}>
              <ClipboardList /> Planning
            </ToggleGroupItem>
            <ToggleGroupItem pressed={tab === "year"} onClick={() => update({ tab: "year" })}>
              <Grid3x3 /> Year
            </ToggleGroupItem>
          </ToggleGroup>
        }
      />

      {!lookups.data ? (
        <Skeleton className="h-64" />
      ) : tab === "patterns" ? (
        <PatternsPanel lookups={lookups.data} />
      ) : tab === "planning" ? (
        <PlanningPanel lookups={lookups.data} />
      ) : tab === "year" ? (
        <YearView onOpenWeek={(week, providerId) => update({ tab: undefined, view: "timeline", date: week, provider: providerId })} />
      ) : (
        <>
          <PublishBar />
          <div className="flex flex-wrap items-center gap-stack">
            <div className="flex items-center gap-inner">
              <Button variant="outline" size="icon" aria-label={`Previous ${weekly ? "week" : "day"}`} title="Previous (←)" onClick={() => update({ date: addDays(date, -step) })}>
                <ChevronLeft />
              </Button>
              <Button variant="outline" title="Go to today (T)" onClick={() => update({ date: undefined })}>Today</Button>
              <Button variant="outline" size="icon" aria-label={`Next ${weekly ? "week" : "day"}`} title="Next (→)" onClick={() => update({ date: addDays(date, step) })}>
                <ChevronRight />
              </Button>
            </div>
            <h2 className="min-w-0 text-title-card font-semibold tabular-nums sm:min-w-52" aria-live="polite">{title}</h2>
            <ToggleGroup aria-label="View" className="sm:ml-auto">
              <ToggleGroupItem pressed={view === "week"} onClick={() => update({ view: undefined })}>Week</ToggleGroupItem>
              <ToggleGroupItem pressed={view === "day"} onClick={() => update({ view: "day" })}>Day</ToggleGroupItem>
              <ToggleGroupItem pressed={view === "timeline"} onClick={() => update({ view: "timeline" })}>Timeline</ToggleGroupItem>
            </ToggleGroup>
            <Button className="ml-auto sm:ml-0" onClick={() => setDialog({ mode: "create", date })}>
              <Plus /> Add shift
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-inner">
            <Button variant={selecting ? "secondary" : "outline"} size="sm" aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
              <MousePointerClick /> Select
            </Button>
            <Button variant="outline" size="sm" onClick={() => setCopyDialog({ mode: weekly ? "week" : "day", from, filters: { siteId: filters.siteId, providerId: filters.providerId }, filterLabel: filterName() || undefined })}>
              <Copy /> Copy {weekly ? "week" : "day"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setClosuresDialog({ date: weekly ? undefined : date })}>
              <CalendarOff /> Holidays and closures
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPrinting(true)} disabled={!lookups.data.sites.length}>
              <Printer /> Print site week
            </Button>
            <Button
              variant={panel ? "secondary" : "outline"}
              size="sm"
              aria-pressed={panel}
              onClick={() => togglePanel(!panel)}
              title={panel ? "Hide the open shifts list" : "Show open shifts beside the calendar"}
            >
              <PanelRight /> Open shifts
              {openShifts.data && openShifts.data.length > 0 && (
                <span className="bg-warning/15 text-warning-foreground rounded-control px-1 text-xs tabular-nums">{openShifts.data.length}</span>
              )}
            </Button>
            <Button variant="ghost" size="sm" className="hidden sm:pointer-fine:inline-flex" onClick={() => setShortcuts(true)} title="Keyboard shortcuts (?)">
              <Keyboard /> Shortcuts
            </Button>
            {view === "timeline" && (
              <ToggleGroup aria-label="Rows" className="ml-auto">
                <ToggleGroupItem pressed={group === "provider"} onClick={() => update({ by: undefined })}>By provider</ToggleGroupItem>
                <ToggleGroupItem pressed={group === "scribe"} onClick={() => update({ by: "scribe" })}>By scribe</ToggleGroupItem>
              </ToggleGroup>
            )}
          </div>

          <div className="grid gap-stack sm:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
            <NativeSelect className="w-full" aria-label="Filter by site" value={filters.siteId ?? ""} onChange={(e) => update({ site: e.target.value || undefined })}>
              <NativeSelectOption value="">All sites</NativeSelectOption>
              {lookups.data.sites.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
            </NativeSelect>
            <NativeSelect className="w-full" aria-label="Filter by provider" value={filters.providerId ?? ""} onChange={(e) => update({ provider: e.target.value || undefined })}>
              <NativeSelectOption value="">All providers</NativeSelectOption>
              {lookups.data.providers
                .filter((p) => !filters.siteId || p.siteIds.includes(filters.siteId))
                .map((p) => <NativeSelectOption key={p.id} value={p.id}>{p.name}</NativeSelectOption>)}
            </NativeSelect>
            <NativeSelect className="w-full" aria-label="Filter by scribe" value={filters.scribeId ?? ""} onChange={(e) => update({ scribe: e.target.value || undefined })}>
              <NativeSelectOption value="">All scribes</NativeSelectOption>
              <NativeSelectOption value="open">Open shifts only</NativeSelectOption>
              {lookups.data.scribes.filter((s) => s.active || s.id === filters.scribeId).map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.name}</NativeSelectOption>)}
            </NativeSelect>
            {filtered && (
              <Button variant="ghost" onClick={() => update({ site: undefined, provider: undefined, scribe: undefined })}>
                <X /> Clear filters
              </Button>
            )}
          </div>
          <SavedViews
            params={params}
            suggestName={filterName()}
            onApply={(qs) => {
              const p = new URLSearchParams(qs);
              update({ site: p.get("site") ?? undefined, provider: p.get("provider") ?? undefined, scribe: p.get("scribe") ?? undefined, view: p.get("view") ?? undefined });
            }}
          />

          {selecting && (
            <BulkBar
              ids={[...selected].filter((id) => list.some((s) => s.id === id))}
              lookups={lookups.data}
              onClear={stopSelecting}
              onSelectAll={() => setSelected(new Set(list.map((s) => s.id)))}
              onSelectOpen={() => setSelected(new Set(list.filter((s) => s.status === "open").map((s) => s.id)))}
            />
          )}

          <p className="text-sm tabular-nums" aria-live="polite">
            {shifts.isPending ? (
              "Loading shifts…"
            ) : (
              <>
                {active.length} {active.length === 1 ? "shift" : "shifts"}
                {", "}
                <span className={cn(open > 0 && "text-warning-foreground font-medium")}>{open} open</span>
                {", "}
                {Math.round(totalHours)} scribe hours
                {drafts > 0 && `, ${drafts} draft`}
                {filtered && " (filtered)"}
                {selecting && " · Select shifts, then pick an action above"}
              </>
            )}
          </p>

          <div className={cn(panel && "grid items-start gap-group xl:grid-cols-[minmax(0,1fr)_min(20rem,40%)]")}>
          <div className="min-w-0">
          {shifts.isError ? (
            <QueryError message="Couldn't load shifts." onRetry={() => shifts.refetch()} className="rounded-card border" />
          ) : view === "week" ? (
            <WeekView
              weekStart={from}
              shifts={list}
              closures={closures.data}
              actions={actions}
              onAdd={(d) => setDialog({ mode: "create", date: d })}
              onPickDay={(d) => update({ view: "day", date: d })}
              onDropShift={(id, d) => void moveShift(id, d)}
              dayExtra={(d) => (
                <>
                  <TimeOffStrip day={d} overlay={timeOff.data} className="mt-1" />
                  <DayNotesLine day={d} data={dayNotes.data} onOpen={setNotesDay} className="mt-1" />
                </>
              )}
              busy={shifts.isFetching && shifts.isPlaceholderData}
            />
          ) : view === "day" ? (
            <DayView
              date={date}
              shifts={list}
              sites={lookups.data.sites}
              closures={closures.data}
              actions={actions}
              onAdd={() => setDialog({ mode: "create", date })}
              onDropSite={(id, siteId) => void moveToSite(id, siteId)}
              extra={
                <>
                  {Object.values(overlayFor(date, timeOff.data)).some((l) => l.length) && <TimeOffStrip day={date} overlay={timeOff.data} className="px-3 pt-1.5" />}
                  <div className="px-3 pt-1.5"><DayNotesLine day={date} data={dayNotes.data} onOpen={setNotesDay} /></div>
                </>
              }
              busy={shifts.isFetching && shifts.isPlaceholderData}
            />
          ) : (
            <TimelineView
              weekStart={from}
              shifts={list}
              group={group}
              rows={
                group === "provider"
                  ? lookups.data.providers.filter((p) => (!filters.siteId || p.siteIds.includes(filters.siteId)) && (!filters.providerId || p.id === filters.providerId))
                  : lookups.data.scribes.filter((s) => s.active && (!filters.scribeId || s.id === filters.scribeId))
              }
              closures={closures.data}
              actions={actions}
              onDrop={(id, d, rowId) => void moveShift(id, d, group === "scribe" ? { scribeId: rowId } : undefined)}
              busy={shifts.isFetching && shifts.isPlaceholderData}
            />
          )}
          </div>
          {panel && (
            <OpenShiftsPanel
              from={from}
              to={to}
              filters={{ siteId: filters.siteId, providerId: filters.providerId }}
              scope={scope}
              onScope={(next) => {
                setScope(next);
                store(SCOPE_KEY, next);
              }}
              lookups={lookups.data}
              onHighlight={setHovered}
              onShow={pointAt}
              onClose={() => togglePanel(false)}
              className="max-h-[28rem] -order-1 xl:order-none xl:sticky xl:top-4 xl:max-h-[calc(100svh-2rem)]"
            />
          )}
          </div>

          <ShiftDialog
            state={dialog}
            lookups={lookups.data}
            onClose={() => setDialog(null)}
            onUndoable={(message, undo) => offerUndo(message, undo)}
            onAddClosure={(s) => {
              setDialog(null);
              setClosuresDialog({ date: toLocalFields(s, s.siteTimezone).date, providerId: s.providerId, kind: "provider_out" });
            }}
          />
          <DayNotesDialog day={notesDay} onClose={() => setNotesDay(null)} />
          <ShortcutsDialog open={shortcuts} onClose={() => setShortcuts(false)} />
          <ClosuresDialog state={closuresDialog} lookups={lookups.data} onClose={() => setClosuresDialog(null)} />
          <CopyDialog state={copyDialog} onClose={() => setCopyDialog(null)} />
          {printing && (
            <PrintSchedule
              weekStart={startOfWeek(date)}
              siteId={filters.siteId ?? lookups.data.sites[0]!.id}
              lookups={lookups.data}
              onSite={(id) => update({ site: id })}
              onClose={() => setPrinting(false)}
            />
          )}
        </>
      )}
    </div>
  );
}
