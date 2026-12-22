/**
 * Calendar: day, week, month, timeline and year views of every Shift, filters and saved filters,
 * drag and drop, select-and-bulk-edit, copy a day or week, holidays and closures, draft schedules
 * and publishing, a printable site week, Undo, and the Open shifts panel beside it. Day notes and
 * the ops log on each day (docs/adr/0025).
 *
 * UI round 3 (W4): one view switch (CLV1) with Regular schedules as its own page and Planning moved
 * to Coverage (CLV2); a one-row toolbar with the rest in one menu and the filters in a sheet (PHO3);
 * summary chips that filter (CLV9); arrow keys between shifts, Move to…, and a keyboard pick-up
 * (CLV17, ACC5); long-press quick actions (PHO10); swipe between weeks on phones (PHO7); drop targets
 * that warn before you let go (CLV14); compact rows (CLV12) and hidden empty weekends (CLV11).
 * Owned by workstream 3: Calendar and scheduling.
 */
import { ChangedProvider, ChangesSince } from "@/features/follow-up/changes";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router";
import { ArrowLeft, Ban, CalendarOff, ChevronLeft, ChevronRight, Copy, CopyPlus, Keyboard, MousePointerClick, MoveRight, PanelRight, Plus, Printer, Repeat, Rows3, StickyNote, UserRound, UserRoundX, X } from "lucide-react";
import { addDays, snapshotOf, startOfWeek, weekdayOf, type ShiftView } from "@scribe-ops/shared";
import { PageHeader } from "@/components/placeholder-page";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Fab } from "@/components/ui/page-actions";
import { FilterSheet, type FilterChip } from "@/components/ui/sheet";
import { Menu, MenuItem, MenuLabel, MenuSeparator, type MenuHandle } from "@/components/ui/menu";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { QueryError } from "@/components/empty-state";
import { useToast } from "@/components/toast";
import { cn } from "@/lib/utils";
import { patch, post } from "@/lib/api";
import { useSwipe } from "@/lib/gestures";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { SplitPane } from "@/components/ui/split-pane";
import {
  browserTimeZone,
  errorMessage,
  formatDay,
  fromLocalFields,
  hours,
  shiftDate,
  shortRange,
  siteCode,
  siteColors,
  lastName,
  toLocalFields,
  todayLocal,
  useLookups,
  useShifts,
} from "@/features/calendar/lib";
import { PatternsPanel } from "@/features/calendar/patterns";
import { ShiftDialog, type ShiftDialogState } from "@/features/calendar/shift-dialog";
import { DayView, TimelineView, WeekView, type DropState, type ShiftActions, type TimelineGroup } from "@/features/calendar/views";
import type { Density } from "@/features/calendar/chip";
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
import { YearView } from "@/features/calendar/year-view";
import { MonthView, monthRange } from "@/features/calendar/month-view";
import { MoveDialog, type MoveDialogState } from "@/features/calendar/move-dialog";
import { SetupChecklist } from "@/features/calendar/setup-checklist";
import { ShortcutsDialog, finePointer } from "@/features/calendar/shortcuts";
import { shiftRecord, useRememberRecord } from "@/features/ease/records";
import { orgZoneNote } from "@/lib/org-zone";

type View = "day" | "week" | "month" | "timeline" | "year";
const VIEWS: { value: View; label: string; key: string }[] = [
  { value: "day", label: "Day", key: "D" },
  { value: "week", label: "Week", key: "W" },
  { value: "month", label: "Month", key: "M" },
  { value: "timeline", label: "Timeline", key: "L" },
  { value: "year", label: "Year", key: "Y" },
];

/** CLV3: the description says what this view is for. */
const DESCRIPTION: Record<View, string> = {
  day: "Check every shift on this day, by site. Drag a shift to another site to move it.",
  week: "Drag a shift to another day, or open it to change its scribe, times or notes.",
  month: "See shifts and open shifts for each day of the month. Choose a day to open it.",
  timeline: "Spot gaps with one row per provider or scribe across the week. Drag a shift to another day or row.",
  year: "See how well each provider's weeks were covered. Choose a square to open that week.",
};

const PANEL_KEY = "roster.calendar.openShiftsPanel";
const SCOPE_KEY = "roster.calendar.openShiftsScope";
const DENSITY_KEY = "roster.calendar.density";
const WEEKENDS_KEY = "roster.calendar.hideWeekends";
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

/** Re-renders every minute, for the now line and dimmed past shifts (CLV10). */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function useWide(query: string) {
  const [on, setOn] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const f = () => setOn(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, [query]);
  return on;
}

export function CalendarPage() {
  const [params] = useSearchParams();
  const tab = params.get("tab");
  // CLV2: Planning moved to Coverage; old links still land there.
  if (tab === "planning") return <Navigate to="/coverage#planning" replace />;
  if (tab === "patterns") return <RegularSchedulesPage />;
  return (
    <UndoProvider>
      <ChangedProvider page="calendar">
        <Calendar />
      </ChangedProvider>
    </UndoProvider>
  );
}

/** CLV1: Regular schedules is its own page, not a Calendar tab. Address kept: /?tab=patterns. */
function RegularSchedulesPage() {
  const lookups = useLookups();
  const [, setParams] = useSearchParams();
  return (
    <div className="space-y-4">
      <PageHeader
        title="Regular schedules"
        description="Set up shifts that repeat every week, every few weeks or on a set day of the month. Roster adds their shifts 8 weeks ahead."
        actions={
          <Button variant="outline" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
            <ArrowLeft /> Calendar
          </Button>
        }
      />
      {lookups.data ? <PatternsPanel lookups={lookups.data} /> : <Skeleton className="h-64" />}
    </div>
  );
}

function Calendar() {
  const [params, setParams] = useSearchParams();
  const rawView = params.get("view");
  const view: View = params.get("tab") === "year" ? "year" : VIEWS.some((v) => v.value === rawView) ? (rawView as View) : "week";
  const by = params.get("by");
  const group: TimelineGroup = by === "scribe" ? "scribe" : by === "site" ? "site" : "provider";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get("date") ?? "") ? params.get("date")! : todayLocal();
  const filters = {
    siteId: params.get("site") ?? undefined,
    providerId: params.get("provider") ?? undefined,
    scribeId: params.get("scribe") ?? undefined,
  };
  const update = useCallback(
    (next: Record<string, string | undefined>) => {
      const p = new URLSearchParams(params);
      p.delete("tab");
      for (const [k, v] of Object.entries(next)) (v ? p.set(k, v) : p.delete(k));
      setParams(p, { replace: true });
    },
    [params, setParams],
  );

  const weekly = view === "week" || view === "timeline";
  const month = monthRange(date);
  const from = view === "month" ? month.from : weekly ? startOfWeek(date) : date;
  const to = view === "month" ? month.to : weekly ? addDays(from, 6) : date;
  const lookups = useLookups();
  const shifts = useShifts(from, to, filters);
  const closures = useClosures(addDays(from, -1), addDays(to, 1));
  const timeOff = useTimeOffOverlay(from, to);
  const dayNotes = useDayNotes(from, to);
  const nowMs = useNow();
  const [notesDay, setNotesDay] = useState<string | null>(null);
  const [shortcuts, setShortcuts] = useState(false);
  const [dialog, setDialog] = useState<ShiftDialogState>(null);
  // EVE4: an opened shift goes to Recent, and the command bar can pin it.
  const openShift = dialog?.mode === "edit" ? dialog.shift : null;
  useRememberRecord(openShift ? shiftRecord(openShift) : null);
  const [moveDialog, setMoveDialog] = useState<MoveDialogState>(null);
  const [closuresDialog, setClosuresDialog] = useState<ClosuresDialogState>(null);
  const [copyDialog, setCopyDialog] = useState<CopyDialogState>(null);
  const [printing, setPrinting] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const lastToggled = useRef<string | null>(null);
  // Open shifts panel: open by default only where it fits beside the grid; closed on phones and tablets,
  // where it would cover the shifts (PHO4, CAL3). Remembered per browser.
  const [panel, setPanel] = useState(() => {
    const v = stored(PANEL_KEY);
    return v === null ? window.matchMedia("(min-width: 1280px)").matches : v !== "0";
  });
  const [scope, setScope] = useState<OpenScope>(() => (stored(SCOPE_KEY) === "all" ? "all" : "view"));
  const [density, setDensity] = useState<Density>(() => (stored(DENSITY_KEY) === "compact" ? "compact" : "comfortable"));
  const [hideWeekendsPref, setHideWeekendsPref] = useState(() => stored(WEEKENDS_KEY) === "1");
  const [hovered, setHovered] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const [dragging, setDragging] = useState<ShiftView | null>(null);
  const [picked, setPicked] = useState<{ id: string; target: string } | null>(null);
  const [announce, setAnnounce] = useState("");
  const [draftF, setDraftF] = useState({ site: "", provider: "", scribe: "" });
  const [menuShift, setMenuShift] = useState<ShiftView | null>(null);
  const menuRef = useRef<MenuHandle>(null);
  const pointTimer = useRef<number>(undefined);
  const openShifts = useOpenShifts();
  // Side by side from 1280px; below that the panel lies over the grid (CAL3) so the week keeps its width.
  const sideBySide = useWide("(min-width: 1280px)");
  const zoneNote = orgZoneNote(browserTimeZone());

  // Links from Today, notifications and Ask Roster (?shift= or ?comments=) open that Shift once it's loaded.
  // ?new=1 (the command bar) opens New shift prefilled from ?scribe=, ?provider=, ?site= and ?date=.
  const linked = params.get("shift") ?? params.get("comments");
  useEffect(() => {
    if (params.get("new") === "1") {
      setDialog({ mode: "create", date, prefill: { siteId: filters.siteId, providerId: filters.providerId, scribeId: filters.scribeId === "open" ? undefined : filters.scribeId } });
      const p = new URLSearchParams(params);
      p.delete("new");
      setParams(p, { replace: true });
      return;
    }
    if (!linked || !shifts.data) return;
    const s = shifts.data.find((x) => x.id === linked);
    if (s) setDialog({ mode: "edit", shift: s });
    const p = new URLSearchParams(params);
    p.delete("shift");
    p.delete("comments");
    setParams(p, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const list = useMemo(() => shifts.data ?? [], [shifts.data]);
  // C3: double-booked shifts (one scribe on two overlapping shifts), counted beside the totals; one tap shows only them.
  const { clashIds, clashPairs } = useMemo(() => {
    const ids = new Set<string>();
    let pairs = 0;
    const live = list.filter((s) => s.scribeId && s.status === "assigned");
    for (let i = 0; i < live.length; i++)
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i]!;
        const b = live[j]!;
        if (a.scribeId === b.scribeId && a.startsAt < b.endsAt && b.startsAt < a.endsAt) {
          ids.add(a.id);
          ids.add(b.id);
          pairs += 1;
        }
      }
    return { clashIds: ids, clashPairs: pairs };
  }, [list]);
  const clashOnly = params.get("clash") === "1" && clashIds.size > 0;
  const shown = useMemo(() => (clashOnly ? list.filter((s) => clashIds.has(s.id)) : list), [clashOnly, clashIds, list]);
  const step = view === "month" ? 0 : weekly ? 7 : 1;
  const go = (dir: -1 | 1) => {
    if (view === "year") return;
    if (view === "month") {
      const m = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
      m.setUTCMonth(m.getUTCMonth() + dir);
      update({ date: m.toISOString().slice(0, 10) });
    } else update({ date: addDays(date, dir * step) });
  };
  const busyAny = !!(dialog || moveDialog || closuresDialog || copyDialog || printing || notesDay || shortcuts);
  const sorted = useMemo(() => [...list].sort((a, b) => shiftDate(a).localeCompare(shiftDate(b)) || a.startsAt.localeCompare(b.startsAt)), [list]);
  const find = (id: string) => list.find((s) => s.id === id);

  // CLV11: weekends can be hidden only while the week shown has no weekend shifts.
  const weekendShifts = list.some((s) => {
    const wd = weekdayOf(shiftDate(s));
    return wd === 0 || wd === 6;
  });
  const hideWeekends = hideWeekendsPref && !weekendShifts && weekly;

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
      // CAL10: "Moved to Fri" with Undo for 10 seconds, right where you are.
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
  const quickPatch = async (s: ShiftView, body: Record<string, unknown>, message: string) => {
    try {
      await patch(`/api/shifts/${s.id}`, body);
      offerUndo(message, { restore: [snapshotOf(s)], removeIds: [] });
      refresh();
    } catch (e) {
      toast(errorMessage(e), "error");
    }
  };

  /** CLV14: where the shift being moved may go, and why not, before it's dropped. */
  const moving = dragging ?? (picked ? (find(picked.id) ?? null) : null);
  const dropState = (day: string, rowId?: string): DropState | null => {
    const s = moving;
    if (!s) return null;
    const toScribe = group === "scribe" && view === "timeline" && rowId !== undefined ? (rowId === "__open" ? null : rowId) : s.scribeId;
    const sameSite = !(group === "site" && view === "timeline" && rowId !== undefined && rowId !== s.siteId);
    if (day === shiftDate(s) && toScribe === s.scribeId && sameSite) return { kind: "same" };
    const closed = (closures.data ?? []).find((c) => day >= c.startDate && day <= c.endDate && (!c.siteId || c.siteId === s.siteId) && (!c.providerId || c.providerId === s.providerId));
    if (closed) return { kind: "closed", note: `Closed: ${closed.name}` };
    if (toScribe) {
      const t = fromLocalFields({ ...toLocalFields(s, s.siteTimezone), date: day }, s.siteTimezone);
      const clash = list.find((o) => o.id !== s.id && o.scribeId === toScribe && o.status !== "cancelled" && o.startsAt < t.endsAt && o.endsAt > t.startsAt);
      if (clash) return { kind: "clash", note: `Clashes with ${lastName(clash.scribeName)}'s ${shortRange(clash)} at ${siteCode(clash.siteName)}` };
    }
    return { kind: "ok" };
  };

  const openMenu = (s: ShiftView, at: { clientX: number; clientY: number }) => {
    setMenuShift(s);
    requestAnimationFrame(() => menuRef.current?.openAt(at));
  };

  const scribeById = useMemo(() => new Map((lookups.data?.scribes ?? []).map((s) => [s.id, s])), [lookups.data]);
  const providerById = useMemo(() => new Map((lookups.data?.providers ?? []).map((p) => [p.id, p])), [lookups.data]);
  const colors = useMemo(() => siteColors(lookups.data?.sites ?? []), [lookups.data]);

  const actions: ShiftActions = {
    onOpen: (s) => setDialog({ mode: "edit", shift: s }),
    selecting,
    selected,
    highlightId: pointed ?? hovered,
    posted,
    onMenu: openMenu,
    density,
    siteColor: colors,
    details: (s) => ({ scribePhone: s.scribeId ? scribeById.get(s.scribeId)?.phone : null, providerSpecialty: providerById.get(s.providerId)?.specialty }),
    onDragStart: (s) => setDragging(s),
    onDragEnd: () => setDragging(null),
    pickedId: picked?.id ?? null,
    nowMs,
    onToggle: (s, range) =>
      setSelected((prev) => {
        const next = new Set(prev);
        // CLV13: Shift-click selects everything between the last pick and this one.
        if (range && lastToggled.current) {
          const a = sorted.findIndex((x) => x.id === lastToggled.current);
          const b = sorted.findIndex((x) => x.id === s.id);
          if (a >= 0 && b >= 0) {
            for (const x of sorted.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(x.id);
            lastToggled.current = s.id;
            return next;
          }
        }
        if (next.has(s.id)) next.delete(s.id);
        else next.add(s.id);
        lastToggled.current = s.id;
        return next;
      }),
  };

  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
    lastToggled.current = null;
  };

  /** CLV17: arrow keys walk between shifts once one has focus. */
  const focusNext = (from: HTMLElement, key: string): boolean => {
    const grid = from.closest("[data-shift-grid]");
    if (!grid) return false;
    const chips = [...grid.querySelectorAll<HTMLElement>("[data-shift-id]")].filter((el) => el.offsetParent !== null);
    const day = from.dataset.day ?? "";
    const row = from.dataset.row ?? "";
    const same = chips.filter((c) => c.dataset.day === day && c.dataset.row === row);
    const i = same.indexOf(from);
    let target: HTMLElement | undefined;
    if (key === "ArrowDown" || key === "ArrowUp") {
      target = same[i + (key === "ArrowDown" ? 1 : -1)];
      if (!target && row) {
        // Timeline: the next row down (or up), same day.
        const rows = [...new Set(chips.map((c) => c.dataset.row ?? ""))];
        const r = rows[rows.indexOf(row) + (key === "ArrowDown" ? 1 : -1)];
        if (r !== undefined) target = chips.find((c) => c.dataset.row === r && c.dataset.day === day) ?? chips.find((c) => c.dataset.row === r);
      }
    } else {
      const days = [...new Set(chips.filter((c) => c.dataset.row === row).map((c) => c.dataset.day ?? ""))].sort();
      const forward = key === "ArrowRight";
      const nextDay = forward ? days.find((d) => d > day) : [...days].reverse().find((d) => d < day);
      if (nextDay) {
        const there = chips.filter((c) => c.dataset.day === nextDay && c.dataset.row === row);
        target = there[Math.min(i, there.length - 1)];
      }
    }
    if (!target) return false;
    target.focus();
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
    return true;
  };

  // Keyboard: T for today, arrow keys for previous/next (or between shifts once one has focus), Esc
  // leaves select mode. Ignored while typing or in a dialog. On a computer also (SCH11): N new shift,
  // D/W/M/L/Y views, A assign the focused shift, M pick it up to move, O open only, S select, ? help.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || busyAny || t.closest("input, textarea, select, [contenteditable], dialog, [role=menu]")) return;
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      // ACC5: a picked-up shift moves with the arrows; Enter drops it, Esc puts it back.
      if (picked) {
        const s = find(picked.id);
        if (k === "ArrowLeft" || k === "ArrowRight") {
          const target = addDays(picked.target, k === "ArrowLeft" ? -1 : 1);
          setPicked({ ...picked, target });
          const st = s && dropState(target);
          setAnnounce(`${formatDay(target, { weekday: "long", month: "long", day: "numeric" })}${st?.note ? `. ${st.note}` : ""}`);
          if (target < from || target > to) update({ date: target });
        } else if (k === "Enter") {
          if (s) void moveShift(s.id, picked.target);
          setAnnounce("Dropped.");
          setPicked(null);
        } else if (k === "Escape") {
          setPicked(null);
          setAnnounce("Move cancelled.");
        } else return;
        e.preventDefault();
        return;
      }
      const chip = t.closest<HTMLElement>("[data-shift-id]");
      if (chip && (k === "ArrowLeft" || k === "ArrowRight" || k === "ArrowUp" || k === "ArrowDown")) {
        if (focusNext(chip, k)) e.preventDefault();
        return;
      }
      if (chip && k === "m") {
        const s = find(chip.dataset.shiftId ?? "");
        if (s && s.status !== "cancelled") {
          setPicked({ id: s.id, target: shiftDate(s) });
          setAnnounce(`Picked up ${s.providerName}'s ${shortRange(s)} shift. Left and right arrows choose the day, Enter drops it, Escape cancels.`);
          e.preventDefault();
        }
        return;
      }
      if (k === "t") update({ date: undefined });
      else if (k === "ArrowLeft") go(-1);
      else if (k === "ArrowRight") go(1);
      else if (k === "Escape" && selecting) stopSelecting();
      else if (!finePointer()) return;
      else if (k === "n") setDialog({ mode: "create", date });
      else if (k === "w") update({ view: undefined });
      else if (k === "d") update({ view: "day" });
      else if (k === "m") update({ view: "month" });
      else if (k === "l") update({ view: "timeline" });
      else if (k === "y") update({ view: "year" });
      else if (k === "o") update({ scribe: filters.scribeId === "open" ? undefined : "open" });
      else if (k === "s") (selecting ? stopSelecting() : setSelecting(true));
      else if (k === "?") setShortcuts(true);
      else if (k === "a") {
        const s = chip ? find(chip.dataset.shiftId ?? "") : undefined;
        if (s) setDialog({ mode: "edit", shift: s });
        else toast("Tab to a shift first, then press A to assign it.");
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // PHO7: swipe left and right on phones to move a day or week, like the arrow keys.
  const swipe = useSwipe({ onLeft: () => go(1), onRight: () => go(-1) });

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
    if (!sideBySide) togglePanel(false);
    setPointed(s.id);
    window.clearTimeout(pointTimer.current);
    pointTimer.current = window.setTimeout(() => setPointed(null), 2500);
  };

  const active = list.filter((s) => s.status !== "cancelled");
  const open = active.filter((s) => s.status === "open").length;
  const drafts = active.filter((s) => s.draft).length;
  const totalHours = active.reduce((h, s) => h + hours(s), 0);
  const oneScribe = filters.scribeId && filters.scribeId !== "open" ? lookups.data?.scribes.find((s) => s.id === filters.scribeId) : undefined;
  const title =
    view === "month"
      ? formatDay(month.first, { month: "long", year: "numeric" })
      : weekly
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
  const datePicker = useRef<HTMLInputElement>(null);
  const hasNote = (d: string) => (dayNotes.data?.notes ?? []).some((n) => n.date === d);

  if (!lookups.data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Calendar" description={DESCRIPTION[view]} />
        <Skeleton className="h-64" />
      </div>
    );
  }
  const L = lookups.data;

  // Filters live in one sheet (PHO3); chosen ones show as chips beside it.
  const chips: FilterChip[] = [
    filters.siteId && { key: "site", label: L.sites.find((s) => s.id === filters.siteId)?.name ?? "Site", onRemove: () => update({ site: undefined }) },
    filters.providerId && { key: "provider", label: L.providers.find((p) => p.id === filters.providerId)?.name ?? "Provider", onRemove: () => update({ provider: undefined }) },
    filters.scribeId && { key: "scribe", label: filters.scribeId === "open" ? "Open shifts only" : (L.scribes.find((s) => s.id === filters.scribeId)?.name ?? "Scribe"), onRemove: () => update({ scribe: undefined }) },
  ].filter(Boolean) as FilterChip[];

  const grid =
    shifts.isError ? (
      <QueryError message="Couldn't load shifts." onRetry={() => shifts.refetch()} className="rounded-card border" />
    ) : view === "year" ? (
      <YearView onOpenWeek={(week, providerId) => update({ view: "timeline", date: week, provider: providerId })} />
    ) : view === "month" ? (
      <MonthView date={date} shifts={shown} closures={closures.data} onPickDay={(d) => update({ view: "day", date: d })} busy={shifts.isFetching && shifts.isPlaceholderData} />
    ) : view === "week" ? (
      <WeekView
        weekStart={from}
        shifts={shown}
        closures={closures.data}
        actions={actions}
        menu={{ onAdd: (d) => setDialog({ mode: "create", date: d }), onNote: setNotesDay, onPickDay: (d) => update({ view: "day", date: d }) }}
        onDropShift={(id, d) => {
          setDragging(null);
          void moveShift(id, d);
        }}
        dayExtra={(d) => <TimeOffStrip day={d} overlay={timeOff.data} className="mx-1.5 mt-1" />}
        hasNote={hasNote}
        dropState={moving ? (d) => (picked ? (d === picked.target ? dropState(d) : null) : dropState(d)) : undefined}
        hideWeekends={hideWeekends}
        busy={shifts.isFetching && shifts.isPlaceholderData}
      />
    ) : view === "day" ? (
      <DayView
        date={date}
        shifts={shown}
        sites={L.sites}
        closures={closures.data}
        actions={actions}
        onAdd={() => setDialog({ mode: "create", date })}
        onDropSite={(id, siteId) => {
          setDragging(null);
          void moveToSite(id, siteId);
        }}
        extra={
          <>
            {Object.values(overlayFor(date, timeOff.data)).some((l) => l.length) && <TimeOffStrip day={date} overlay={timeOff.data} className="px-3 pt-1.5" />}
            {hasNote(date) && (
              <div className="px-3 pt-1.5">
                <DayNotesLine day={date} data={dayNotes.data} onOpen={setNotesDay} />
              </div>
            )}
          </>
        }
        busy={shifts.isFetching && shifts.isPlaceholderData}
      />
    ) : (
      <TimelineView
        weekStart={from}
        shifts={shown}
        group={group}
        rows={
          group === "site"
            ? L.sites.filter((x) => !filters.siteId || x.id === filters.siteId)
            : group === "provider"
            ? L.providers.filter((p) => (!filters.siteId || p.siteIds.includes(filters.siteId)) && (!filters.providerId || p.id === filters.providerId))
            : L.scribes.filter((s) => s.active && (!filters.scribeId || s.id === filters.scribeId))
        }
        closures={closures.data}
        actions={actions}
        onDrop={(id, d, rowId) => {
          setDragging(null);
          if (group === "site") {
            const s = find(id);
            void (async () => {
              if (s && shiftDate(s) !== d) await moveShift(id, d);
              if (rowId && s && rowId !== s.siteId) await moveToSite(id, rowId);
            })();
            return;
          }
          void moveShift(id, d, group === "scribe" ? { scribeId: rowId } : undefined);
        }}
        dropState={moving ? (d, r) => (picked ? (d === picked.target ? dropState(d, r) : null) : dropState(d, r)) : undefined}
        hideWeekends={hideWeekends}
        busy={shifts.isFetching && shifts.isPlaceholderData}
      />
    );

  const panelEl = panel && view !== "year" && (
    <OpenShiftsPanel
      from={from}
      to={to}
      filters={{ siteId: filters.siteId, providerId: filters.providerId }}
      scope={scope}
      onScope={(next) => {
        setScope(next);
        store(SCOPE_KEY, next);
      }}
      lookups={L}
      onHighlight={setHovered}
      onShow={pointAt}
      onClose={() => togglePanel(false)}
      className={sideBySide ? "sticky top-4 max-h-[calc(100svh-2rem)]" : "h-full max-h-none rounded-none border-0"}
    />
  );

  return (
    <div className="space-y-4" data-wide="" data-shortcuts-owner="calendar">
      <PageHeader
        title="Calendar"
        description={
          <>
            {DESCRIPTION[view]}
            {zoneNote && <span className="text-muted-foreground block text-xs">{zoneNote}</span>}
          </>
        }
        actions={
          <Button className="max-md:hidden" onClick={() => setDialog({ mode: "create", date })}>
            <Plus /> Add shift
          </Button>
        }
      />
      <ChangesSince />
      {/* Above the sticky day headers, which share z-sticky. */}
      <Fab label="Add shift" className="z-tabbar" onClick={() => setDialog({ mode: "create", date })} />

      <SetupChecklist lookups={L} />
      {view !== "year" && <PublishBar />}

      {/* PHO3: one row of navigation and the view switch; everything else is in ⋯ and the filter sheet. */}
      <div className="flex flex-wrap items-center gap-stack" role="toolbar" aria-label="Calendar">
        {view !== "year" && (
          <div className="flex items-center gap-inner">
            <Button variant="outline" size="icon" aria-label={`Previous ${view === "month" ? "month" : weekly ? "week" : "day"}`} title="Previous (←)" onClick={() => go(-1)}>
              <ChevronLeft />
            </Button>
            <Button variant="outline" title="Go to today (T)" onClick={() => update({ date: undefined })}>
              Today
            </Button>
            <Button variant="outline" size="icon" aria-label={`Next ${view === "month" ? "month" : weekly ? "week" : "day"}`} title="Next (→)" onClick={() => go(1)}>
              <ChevronRight />
            </Button>
          </div>
        )}
        {view !== "year" && (
          // CAL7: the date range opens a date picker to jump to any week.
          <div className="relative min-w-0">
            <button
              type="button"
              className="hover:bg-accent inline-flex min-h-9 items-center rounded-control px-1 text-left text-title-card font-semibold tabular-nums pointer-coarse:min-h-11 sm:min-w-52"
              aria-label={`${title}. Choose a date to jump to`}
              onClick={() => {
                const el = datePicker.current;
                if (!el) return;
                try {
                  el.showPicker();
                } catch {
                  el.focus();
                  el.click();
                }
              }}
            >
              <span aria-live="polite">{title}</span>
            </button>
            <input
              ref={datePicker}
              type="date"
              tabIndex={-1}
              aria-hidden
              className="pointer-events-none absolute inset-0 opacity-0"
              value={date}
              onChange={(e) => e.target.value && update({ date: e.target.value })}
            />
          </div>
        )}
        {/* C2: phones get one "Week ▾" menu beside the dates instead of a row of five, so the shifts start higher up. */}
        <NativeSelect aria-label="Calendar view" className="ml-auto w-auto sm:hidden" value={view} onChange={(e) => update({ view: e.target.value === "week" ? undefined : e.target.value })}>
          {VIEWS.map((v) => (
            <NativeSelectOption key={v.value} value={v.value}>
              {v.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <ToggleGroup aria-label="View" className="max-w-full shrink-0 max-sm:hidden sm:ml-auto sm:overflow-x-auto">
          {VIEWS.map((v) => (
            <ToggleGroupItem key={v.value} pressed={view === v.value} onClick={() => update({ view: v.value === "week" ? undefined : v.value })} title={`${v.label} (${v.key})`}>
              {v.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {view !== "year" && (
        <div className="flex flex-wrap items-center gap-stack">
          <FilterSheet
            chips={chips}
            onOpen={() => setDraftF({ site: filters.siteId ?? "", provider: filters.providerId ?? "", scribe: filters.scribeId ?? "" })}
            onApply={() => update({ site: draftF.site || undefined, provider: draftF.provider || undefined, scribe: draftF.scribe || undefined })}
            onClear={() => update({ site: undefined, provider: undefined, scribe: undefined })}
          >
            <Field label="Site">
              <NativeSelect className="w-full" value={draftF.site} onChange={(e) => setDraftF({ ...draftF, site: e.target.value })}>
                <NativeSelectOption value="">All sites</NativeSelectOption>
                {L.sites.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Provider">
              <NativeSelect className="w-full" value={draftF.provider} onChange={(e) => setDraftF({ ...draftF, provider: e.target.value })}>
                <NativeSelectOption value="">All providers</NativeSelectOption>
                {L.providers
                  .filter((p) => !draftF.site || p.siteIds.includes(draftF.site))
                  .map((p) => (
                    <NativeSelectOption key={p.id} value={p.id}>
                      {p.name}
                    </NativeSelectOption>
                  ))}
              </NativeSelect>
            </Field>
            <Field label="Scribe">
              <NativeSelect className="w-full" value={draftF.scribe} onChange={(e) => setDraftF({ ...draftF, scribe: e.target.value })}>
                <NativeSelectOption value="">All scribes</NativeSelectOption>
                <NativeSelectOption value="open">Open shifts only</NativeSelectOption>
                {L.scribes
                  .filter((s) => s.active || s.id === draftF.scribe)
                  .map((s) => (
                    <NativeSelectOption key={s.id} value={s.id}>
                      {s.name}
                    </NativeSelectOption>
                  ))}
              </NativeSelect>
            </Field>
          </FilterSheet>
          <SavedViews
            params={params}
            suggestName={filterName()}
            onApply={(qs) => {
              const p = new URLSearchParams(qs);
              update({ site: p.get("site") ?? undefined, provider: p.get("provider") ?? undefined, scribe: p.get("scribe") ?? undefined, view: p.get("view") ?? undefined });
            }}
          />
          {view === "timeline" && (
            <ToggleGroup aria-label="Rows">
              <ToggleGroupItem pressed={group === "provider"} onClick={() => update({ by: undefined })}>
                By provider
              </ToggleGroupItem>
              <ToggleGroupItem pressed={group === "scribe"} onClick={() => update({ by: "scribe" })}>
                By scribe
              </ToggleGroupItem>
              <ToggleGroupItem pressed={group === "site"} onClick={() => update({ by: "site" })}>
                By site
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          <div className="ml-auto flex items-center gap-inner">
            <Button
              variant={panel ? "secondary" : "outline"}
              size="sm"
              aria-pressed={panel}
              onClick={() => togglePanel(!panel)}
              title={panel ? "Hide the open shifts list" : "Show open shifts beside the calendar"}
            >
              <PanelRight /> Open shifts
              {openShifts.data && openShifts.data.length > 0 && <span className="bg-status-open text-status-open-foreground rounded-control px-1 text-xs tabular-nums">{openShifts.data.length}</span>}
            </Button>
            <Menu label="More calendar actions" placement="bottom-end">
              <MenuItem icon={MousePointerClick} shortcut="S" onSelect={() => (selecting ? stopSelecting() : setSelecting(true))}>
                {selecting ? "Stop selecting" : "Select shifts"}
              </MenuItem>
              <MenuItem
                icon={Copy}
                onSelect={() => setCopyDialog({ mode: view === "day" ? "day" : "week", from: view === "day" ? date : startOfWeek(date), filters: { siteId: filters.siteId, providerId: filters.providerId }, filterLabel: filterName() || undefined })}
              >
                Copy {view === "day" ? "day" : "week"}
              </MenuItem>
              {view === "day" && (
                <MenuItem icon={StickyNote} onSelect={() => setNotesDay(date)}>
                  {hasNote(date) ? "Day notes" : "Add a note"}
                </MenuItem>
              )}
              <MenuItem icon={CalendarOff} onSelect={() => setClosuresDialog({ date: view === "day" ? date : undefined })}>
                Holidays and closures
              </MenuItem>
              <MenuItem icon={Printer} disabled={!L.sites.length} onSelect={() => setPrinting(true)}>
                Print site week
              </MenuItem>
              <MenuItem icon={Repeat} onSelect={() => setParams(new URLSearchParams({ tab: "patterns" }))}>
                Regular schedules
              </MenuItem>
              <MenuSeparator />
              <MenuLabel>Show</MenuLabel>
              <MenuItem
                icon={Rows3}
                onSelect={() => {
                  const next = density === "compact" ? "comfortable" : "compact";
                  setDensity(next);
                  store(DENSITY_KEY, next);
                }}
              >
                {density === "compact" ? "Roomy rows" : "Compact rows"}
              </MenuItem>
              {weekly && (
                <MenuItem
                  icon={CalendarOff}
                  disabled={weekendShifts}
                  onSelect={() => {
                    setHideWeekendsPref(!hideWeekendsPref);
                    store(WEEKENDS_KEY, hideWeekendsPref ? "0" : "1");
                  }}
                >
                  {hideWeekendsPref && !weekendShifts ? "Show weekends" : weekendShifts ? "Hide weekends (this week has weekend shifts)" : "Hide weekends"}
                </MenuItem>
              )}
              {finePointer() && (
                <MenuItem icon={Keyboard} shortcut="?" onSelect={() => setShortcuts(true)}>
                  Keyboard shortcuts
                </MenuItem>
              )}
            </Menu>
          </div>
        </div>
      )}

      {view !== "year" && (
        // CLV9: the summary is also a set of filters.
        <div className="flex flex-wrap items-center gap-inner text-sm tabular-nums" aria-live="polite">
          {shifts.isPending ? (
            <span>Loading shifts…</span>
          ) : (
            <>
              <span>
                {active.length} {active.length === 1 ? "shift" : "shifts"}
              </span>
              <button
                type="button"
                aria-pressed={filters.scribeId === "open"}
                onClick={() => update({ scribe: filters.scribeId === "open" ? undefined : "open" })}
                className={cn("rounded-pill border px-2.5 py-0.5 font-medium pointer-coarse:py-2", open > 0 ? "bg-status-open text-status-open-foreground border-transparent" : "text-muted-foreground", filters.scribeId === "open" && "selected border-brand")}
              >
                {open} open
              </button>
              <span>{Math.round(totalHours)} scribe hours</span>
              {drafts > 0 && <span className="text-status-draft-foreground">{drafts} draft</span>}
              {clashPairs > 0 && (
                <button
                  type="button"
                  aria-pressed={clashOnly}
                  onClick={() => update({ clash: clashOnly ? undefined : "1" })}
                  title="A scribe is booked on two shifts at the same time. Show only those shifts."
                  className={cn("bg-destructive/10 text-destructive rounded-pill border border-transparent px-2.5 py-0.5 font-medium pointer-coarse:py-2", clashOnly && "selected border-destructive")}
                >
                  {clashPairs} {clashPairs === 1 ? "clash" : "clashes"}
                </button>
              )}
              {oneScribe && (
                // CAL9: one scribe's week, and how much room before overtime.
                <span className="text-muted-foreground">
                  · {oneScribe.name}: {Math.round(totalHours * 10) / 10} h this {view === "month" ? "month" : "week"}
                  {weekly && (totalHours >= 40 ? `, ${Math.round((totalHours - 40) * 10) / 10} h over 40` : `, ${Math.round((40 - totalHours) * 10) / 10} h before overtime`)}
                </span>
              )}
              {filtered && !oneScribe && <span className="text-muted-foreground">(filtered)</span>}
            </>
          )}
        </div>
      )}

      <p className="sr-only" aria-live="assertive">
        {announce}
      </p>

      <div {...swipe} className="min-w-0">
        {sideBySide && panelEl ? (
          <SplitPane id="calendar" side={panelEl} sideLabel="Open shifts" min={280} max={480}>
            <section aria-label="Shifts">{grid}</section>
          </SplitPane>
        ) : (
          <section aria-label={view === "year" ? "Year" : "Shifts"}>{grid}</section>
        )}
      </div>

      {!sideBySide && panelEl && (
        // CAL3, PHO4: below 1280px the panel lies over the grid instead of squeezing it.
        <div className="fixed inset-0 z-panel" onClick={(e) => e.target === e.currentTarget && togglePanel(false)}>
          <div className="bg-foreground/20 absolute inset-0" aria-hidden />
          <aside aria-label="Open shifts" className="bg-card shadow-modal absolute inset-y-0 right-0 flex w-[min(100%,var(--panel-width,360px))] flex-col pt-[env(safe-area-inset-top)] pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
            {panelEl}
          </aside>
        </div>
      )}

      {selecting && (
        <BulkBar
          ids={[...selected].filter((id) => list.some((s) => s.id === id))}
          lookups={L}
          onClear={stopSelecting}
          onSelectAll={() => setSelected(new Set(list.map((s) => s.id)))}
          onSelectOpen={() => setSelected(new Set(list.filter((s) => s.status === "open").map((s) => s.id)))}
        />
      )}

      {/* PHO10: long-press (or right-click) a shift for the common edits. */}
      <Menu ref={menuRef} label={menuShift ? `Actions for ${menuShift.providerName}'s ${shortRange(menuShift)} shift` : "Shift actions"} trigger={null}>
        {menuShift && (
          <>
            <MenuLabel>
              {shortRange(menuShift)} · {lastName(menuShift.providerName)} · {menuShift.scribeName ?? "Open"}
            </MenuLabel>
            <MenuItem icon={UserRound} onSelect={() => setDialog({ mode: "edit", shift: menuShift })}>
              {menuShift.scribeId ? "Change scribe…" : "Assign…"}
            </MenuItem>
            {menuShift.scribeId && menuShift.status !== "cancelled" && (
              <MenuItem icon={UserRoundX} onSelect={() => void quickPatch(menuShift, { scribeId: null }, `${menuShift.providerName}'s shift opened`)}>
                Make it open
              </MenuItem>
            )}
            {menuShift.status !== "cancelled" && (
              <MenuItem icon={MoveRight} onSelect={() => setMoveDialog({ mode: "move", shift: menuShift })}>
                Move to…
              </MenuItem>
            )}
            <MenuItem icon={CopyPlus} onSelect={() => setMoveDialog({ mode: "copy", shift: menuShift })}>
              Copy to…
            </MenuItem>
            {menuShift.status !== "cancelled" && (
              <>
                <MenuSeparator />
                <MenuItem icon={Ban} destructive onSelect={() => void quickPatch(menuShift, { state: "cancelled" }, `${menuShift.providerName}'s shift cancelled`)}>
                  Cancel shift
                </MenuItem>
              </>
            )}
          </>
        )}
      </Menu>

      <ShiftDialog
        state={dialog}
        lookups={L}
        recent={list}
        defaults={{ siteId: filters.siteId, providerId: filters.providerId }}
        onClose={() => setDialog(null)}
        onUndoable={(message, undo) => offerUndo(message, undo)}
        onAddClosure={(s) => {
          setDialog(null);
          setClosuresDialog({ date: toLocalFields(s, s.siteTimezone).date, providerId: s.providerId, kind: "provider_out" });
        }}
      />
      <MoveDialog
        state={moveDialog}
        onClose={() => setMoveDialog(null)}
        onDone={(message, undo) => {
          offerUndo(message, undo);
          refresh();
        }}
      />
      <DayNotesDialog day={notesDay} onClose={() => setNotesDay(null)} />
      <ShortcutsDialog open={shortcuts} onClose={() => setShortcuts(false)} />
      <ClosuresDialog state={closuresDialog} lookups={L} onClose={() => setClosuresDialog(null)} />
      <CopyDialog state={copyDialog} onClose={() => setCopyDialog(null)} />
      {printing && <PrintSchedule weekStart={startOfWeek(date)} siteId={filters.siteId ?? L.sites[0]!.id} lookups={L} onSite={(id) => update({ site: id })} onClose={() => setPrinting(false)} />}
      {picked && (
        <div role="status" className="bg-foreground text-background shadow-modal fixed inset-x-4 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-toast mx-auto flex max-w-md items-center gap-stack rounded-card px-4 py-2 text-sm md:bottom-6">
          <span className="min-w-0 flex-1">
            Moving to {formatDay(picked.target, { weekday: "short", month: "short", day: "numeric" })}. ← → choose, Enter drops, Esc cancels.
          </span>
          <button type="button" className="hover:bg-background/15 inline-flex size-7 items-center justify-center rounded-control" onClick={() => setPicked(null)}>
            <X className="size-3.5" aria-hidden />
            <span className="sr-only">Cancel move</span>
          </button>
        </div>
      )}
    </div>
  );
}
