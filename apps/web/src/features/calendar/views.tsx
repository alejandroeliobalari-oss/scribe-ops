/**
 * Week, day and timeline views of the Shift calendar. Owned by workstream 3: Calendar and scheduling;
 * redesigned in UI round 3 (W4).
 *
 * Shifts can be dragged (SCH1): to another day in the week view, to another Site in the day view,
 * and to another day or row (Provider or Scribe) in the timeline. While dragging, days show where
 * the shift can go and which would clash, before you let go (CLV14). In select mode a click selects
 * a Shift for bulk edit instead of opening it (SCH2). Drafts are hatched (CLV15) and days a Closure
 * covers are marked (SCH4, SCH5). Day headers stay pinned (CLV16); Day and Timeline show a line at
 * the current time and dim what has ended (CLV10).
 */
import { useEffect, useRef, useState } from "react";
import { CalendarOff, CalendarPlus, Check, ChevronDown, ChevronRight, Plus, StickyNote } from "lucide-react";
import type { ClosureView, ShiftView } from "@scribe-ops/shared";
import { addDays, closureCovers, describeClosure, localTime } from "@scribe-ops/shared";
import { EmptyState } from "@/components/empty-state";
import { SetupLink } from "@/features/setup/setup-link";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { formatDay, formatRange, shiftDate, todayLocal } from "./lib";
import { StatusBadge } from "./parts";
import { DRAFT_HATCH, DRAG_TYPE, ShiftChip, shiftDetails, type ShiftActions } from "./chip";
import { orgZone } from "@/lib/org-zone";

export { shiftLabel, type ShiftActions } from "./chip";

/** What dropping the dragged (or keyboard-picked) shift on a day would do (CLV14). */
export type DropState = { kind: "ok" | "clash" | "closed" | "same"; note?: string };

function byDay(shifts: ShiftView[]) {
  const m = new Map<string, ShiftView[]>();
  for (const s of shifts) {
    const d = shiftDate(s);
    m.set(d, [...(m.get(d) ?? []), s]);
  }
  return m;
}

function useDrop(onDrop: (shiftId: string) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: React.DragEvent) => {
        const id = e.dataTransfer.getData(DRAG_TYPE);
        setOver(false);
        if (id) {
          e.preventDefault();
          onDrop(id);
        }
      },
    },
  };
}

/** Outline and note for a day while a shift is being moved. */
function dropClasses(state: DropState | null | undefined, over: boolean) {
  if (!state) return over ? "bg-primary/5 outline-primary outline-2 -outline-offset-2 outline-dashed" : undefined;
  if (state.kind === "same") return undefined;
  if (state.kind === "ok") return cn("outline-brand/60 outline-2 -outline-offset-2 outline-dashed", over && "bg-selected outline-solid");
  return cn("outline-warning outline-2 -outline-offset-2 outline-dashed bg-warning/5", over && "bg-warning/15 outline-solid");
}

function DropNote({ state }: { state: DropState | null | undefined }) {
  if (!state || state.kind === "ok" || state.kind === "same" || !state.note) return null;
  return (
    <p role="status" className="text-warning-foreground bg-warning/10 mx-1.5 mt-1 rounded-control px-1.5 py-0.5 text-xs font-medium">
      {state.note}
    </p>
  );
}

/** Closures covering a day for the Shifts shown (or for anyone when no Shift is there). */
export function closuresOn(closures: ClosureView[] | undefined, date: string) {
  return (closures ?? []).filter((c) => date >= c.startDate && date <= c.endDate);
}

function ClosureTags({ closures }: { closures: ClosureView[] }) {
  if (!closures.length) return null;
  return (
    <div className="flex flex-wrap gap-inner px-1.5 pt-1.5">
      {closures.map((c) => (
        <span key={c.id} className="bg-muted text-muted-foreground inline-flex max-w-full items-center gap-inner rounded-control px-1.5 py-0.5 text-xs" title={describeClosure(c)}>
          <CalendarOff className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{describeClosure(c)}</span>
        </span>
      ))}
    </div>
  );
}

export interface DayMenu {
  onAdd: (date: string) => void;
  onNote: (date: string) => void;
  onPickDay: (date: string) => void;
}

/** The day's ⋯ menu (CLV4): add a shift, add a note, open the day. Notes show only where there is one. */
function DayActions({ date, menu, hasNote }: { date: string; menu: DayMenu; hasNote: boolean }) {
  const longDay = formatDay(date, { weekday: "long", month: "long", day: "numeric" });
  return (
    <Menu label={`Actions for ${longDay}`} triggerClassName="size-7">
      <MenuItem icon={Plus} onSelect={() => menu.onAdd(date)}>
        Add shift
      </MenuItem>
      <MenuItem icon={StickyNote} onSelect={() => menu.onNote(date)}>
        {hasNote ? "Day notes" : "Add a note"}
      </MenuItem>
      <MenuItem icon={CalendarPlus} onSelect={() => menu.onPickDay(date)}>
        Open in day view
      </MenuItem>
    </Menu>
  );
}

function WeekDay({
  date,
  list,
  closures,
  actions,
  menu,
  onDropShift,
  extra,
  hasNote,
  drop: dropState,
  showEmpty,
}: {
  date: string;
  list: ShiftView[];
  closures: ClosureView[];
  actions: ShiftActions;
  menu: DayMenu;
  onDropShift: (shiftId: string, date: string) => void;
  extra?: React.ReactNode;
  hasNote: boolean;
  drop?: DropState | null;
  showEmpty: boolean;
}) {
  const drop = useDrop((id) => onDropShift(id, date));
  const open = list.filter((s) => s.status === "open").length;
  const isToday = date === todayLocal();
  const longDay = formatDay(date, { weekday: "long", month: "long", day: "numeric" });
  const empty = list.length === 0;
  return (
    <section
      {...drop.props}
      data-day-column={date}
      className={cn("bg-background group flex flex-col", empty && !closures.length ? "md:min-h-28" : "md:min-h-64", dropClasses(dropState, drop.over))}
      aria-label={longDay}
    >
      {/* CLV16: the day names stay in view on long weeks. */}
      <header className="@container bg-background/95 sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-sticky flex flex-wrap items-center justify-between gap-x-inner gap-y-0.5 border-b scroll-line px-2 py-1.5 backdrop-blur md:top-0">
        <button
          type="button"
          onClick={() => menu.onPickDay(date)}
          aria-current={isToday ? "date" : undefined}
          className="flex min-h-6 shrink-0 items-center gap-inner rounded-control px-1 text-sm whitespace-nowrap hover:underline"
        >
          <span className="text-muted-foreground text-xs">{formatDay(date, { weekday: "short" })}</span>{" "}
          <span className={cn("font-semibold tabular-nums", isToday && "bg-brand text-brand-foreground rounded-control px-1")}>{Number(date.slice(8))}</span>
          {/* CAL11: a word, not only a colored number. */}
          {isToday && <span className="text-brand text-xs font-semibold md:sr-only">Today</span>}
          <span className="sr-only">: open {longDay} in day view</span>
        </button>
        {/* Narrow columns put these on a second line rather than cut the date. */}
        <div className="ml-auto flex items-center gap-inner">
          {hasNote && (
            <button type="button" onClick={() => menu.onNote(date)} className="text-info hover:bg-accent inline-flex size-7 items-center justify-center rounded-control" aria-label={`Note for ${longDay}`}>
              <StickyNote className="size-3.5" aria-hidden />
            </button>
          )}
          {open > 0 && (
            <span className="bg-status-open text-status-open-foreground rounded-pill px-1.5 text-xs font-medium whitespace-nowrap tabular-nums">
              {open}
              <span className="@max-[9rem]:sr-only"> open</span>
            </span>
          )}
          <DayActions date={date} menu={menu} hasNote={hasNote} />
        </div>
      </header>
      <ClosureTags closures={closures} />
      {extra}
      <DropNote state={dropState} />
      <div className={cn("flex flex-col p-1.5", actions.density === "compact" ? "gap-0.5" : "gap-inner")} data-day={date}>
        {list.map((s) => (
          <ShiftChip key={s.id} shift={s} actions={actions} />
        ))}
        {empty && showEmpty && <p className="text-muted-foreground px-1 py-0.5 text-xs md:sr-only">No shifts</p>}
      </div>
    </section>
  );
}

export function WeekView({
  weekStart,
  shifts,
  closures,
  actions,
  menu,
  onDropShift,
  dayExtra,
  hasNote,
  dropState,
  hideWeekends,
  busy,
}: {
  weekStart: string;
  shifts: ShiftView[];
  closures?: ClosureView[];
  actions: ShiftActions;
  menu: DayMenu;
  onDropShift: (shiftId: string, date: string) => void;
  /** Rendered under each day's header (e.g. time off). */
  dayExtra?: (date: string) => React.ReactNode;
  hasNote: (date: string) => boolean;
  dropState?: (date: string) => DropState | null;
  hideWeekends?: boolean;
  busy?: boolean;
}) {
  const all = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const days = hideWeekends ? all.slice(0, 5) : all;
  const grouped = byDay(shifts);
  const today = todayLocal();
  // CAL12: on phones, days before today fold into one row.
  const past = days.filter((d) => d < today);
  const [showPast, setShowPast] = useState(false);
  const firstRef = useRef<HTMLDivElement>(null);
  // CAL11: on phones the list opens at today.
  useEffect(() => {
    // Not on very short windows (a laptop at 400% zoom): jumping there tucks the toolbar out of reach.
    if (!window.matchMedia("(max-width: 767px) and (min-height: 30rem)").matches) return;
    // Only when today starts below the screen (less than its heading and a shift showing): if it's in view, the page stays put, so the
    // toolbar isn't left half under the sticky header (W11, axe target-size on the view switch).
    const col = firstRef.current?.querySelector<HTMLElement>(`[data-day-column="${today}"]`);
    if (!col || col.getBoundingClientRect().top <= window.innerHeight - 160) return;
    col.scrollIntoView({ block: "start" });
    // And never leave the toolbar half under the header (or a sliver of it at the top of the screen): tuck it fully out of sight.
    // Again once the page settles, because shifts and banners that load just after can nudge it back into a thin strip.
    let y = -1;
    const tuck = () => {
      if (window.scrollY < y - 40) return; // they scrolled back up themselves: leave the page where they put it
      const r = document.querySelector<HTMLElement>('[role="toolbar"][aria-label="Calendar"]')?.getBoundingClientRect();
      if (r && r.bottom > 0 && r.top < 64) {
        // A short week can't scroll that far (the page bottoms out with a sliver showing): bring the whole toolbar back in view instead.
        const room = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
        window.scrollBy(0, r.bottom <= room ? r.bottom : r.top - 64);
      }
      y = window.scrollY;
    };
    tuck();
    const timers = [150, 500, 1200].map((ms) => window.setTimeout(tuck, ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekStart]);
  const pastShifts = past.reduce((n, d) => n + (grouped.get(d)?.length ?? 0), 0);
  // C2: on phones, a 7-day strip over the list (like Remote, DoorDash Dasher and Grab): a dot marks days with shifts, a tap jumps there.
  // Not on very short windows (a laptop at 400% zoom), where the floating Add button would sit over half of it.
  const jumpTo = (d: string) => {
    if (past.length > 1 && d < today) setShowPast(true);
    requestAnimationFrame(() => firstRef.current?.querySelector<HTMLElement>(`[data-day-column="${d}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };
  return (
    <>
      <nav aria-label="Days this week" className="bg-card mb-2 grid gap-px overflow-hidden rounded-card border md:hidden [@media(max-height:30rem)]:hidden" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {days.map((d) => {
          const n = (grouped.get(d) ?? []).filter((s) => s.status !== "cancelled").length;
          const isToday = d === today;
          return (
            <button
              key={d}
              type="button"
              onClick={() => jumpTo(d)}
              className={cn("flex min-h-touch flex-col items-center justify-center gap-0.5 py-1 text-xs", d < today && "text-muted-foreground")}
            >
              {/* Named by its text (no aria-label), so what is read matches what is shown. aria-current stays on the day headers below. */}
              <span aria-hidden>{formatDay(d, { weekday: "narrow" })}</span>
              <span className="sr-only">{formatDay(d, { weekday: "long", month: "long" })} </span>
              <span className={cn("grid size-7 place-items-center rounded-full text-sm font-semibold tabular-nums", isToday && "bg-brand text-brand-foreground")}>{Number(d.slice(8))}</span>
              <span className="sr-only">
                {isToday ? ", today" : ""}, {n} {n === 1 ? "shift" : "shifts"}
              </span>
              <span aria-hidden className={cn("size-1.5 rounded-full", n ? "bg-brand" : "bg-transparent")} />
            </button>
          );
        })}
      </nav>
    <div
      ref={firstRef}
      aria-busy={busy || undefined}
      data-shift-grid
      // overflow-clip (not hidden) keeps the rounded corners without breaking the sticky day headers.
      className={cn("grid gap-px overflow-clip rounded-card border bg-[var(--border)] transition-opacity", hideWeekends ? "md:grid-cols-5" : "md:grid-cols-7", busy && "opacity-60")}
    >
      {past.length > 1 && (
        <button
          type="button"
          className="bg-background text-muted-foreground hover:text-foreground flex items-center gap-inner px-3 py-2 text-left text-sm md:hidden"
          aria-expanded={showPast}
          onClick={() => setShowPast((v) => !v)}
        >
          {showPast ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
          Earlier this week
          <span className="ml-auto text-xs tabular-nums">
            {pastShifts} {pastShifts === 1 ? "shift" : "shifts"}
          </span>
        </button>
      )}
      {days.map((d) => (
        <div key={d} className={cn("contents", past.length > 1 && d < today && !showPast && "max-md:hidden")}>
          <WeekDay
            date={d}
            list={grouped.get(d) ?? []}
            closures={closuresOn(closures, d)}
            actions={actions}
            menu={menu}
            onDropShift={onDropShift}
            extra={dayExtra?.(d)}
            hasNote={hasNote(d)}
            drop={dropState?.(d)}
            showEmpty
          />
        </div>
      ))}
    </div>
    </>
  );
}

/** "Now" between the shifts that have started and those still to come (CLV10, Day view). */
function NowRow() {
  return (
    <li aria-hidden className="relative h-0">
      <span className="bg-destructive absolute inset-x-0 -top-px h-0.5" />
      <span className="bg-destructive text-background absolute -top-2 left-3 rounded-pill px-1.5 text-[0.625rem] leading-4 font-semibold">Now</span>
    </li>
  );
}

function SiteSection({ site, siteId, list, actions, onDropSite, nowMs, isToday }: { site: string; siteId: string; list: ShiftView[]; actions: ShiftActions; onDropSite: (shiftId: string, siteId: string) => void; nowMs: number; isToday: boolean }) {
  const drop = useDrop((id) => onDropSite(id, siteId));
  const sorted = [...list].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const nowAt = isToday ? sorted.findIndex((s) => Date.parse(s.startsAt) > nowMs) : -1;
  return (
    <section {...drop.props} aria-label={site} className={cn("bg-card overflow-hidden rounded-card border", drop.over && "outline-primary outline-2 outline-dashed")}>
      <h3 className="bg-muted/50 flex items-center justify-between border-b px-4 py-2 text-title-card font-semibold">
        {site}
        <span className="text-muted-foreground text-xs font-normal tabular-nums">
          {list.length} {list.length === 1 ? "shift" : "shifts"}
        </span>
      </h3>
      <ul className="divide-y" data-day={sorted[0] ? shiftDate(sorted[0]) : undefined}>
        {sorted.map((s, i) => {
          const isSelected = actions.selected?.has(s.id) ?? false;
          const ended = Date.parse(s.endsAt) < nowMs;
          return (
            <DayRow key={s.id} s={s} actions={actions} isSelected={isSelected} ended={ended} nowBefore={i === nowAt} />
          );
        })}
        {isToday && nowAt === -1 && sorted.length > 0 && <NowRow />}
        {list.length === 0 && <li className="text-muted-foreground px-4 py-row text-sm">Drop a shift here to move it to {site}.</li>}
      </ul>
    </section>
  );
}

function DayRow({ s, actions, isSelected, ended, nowBefore }: { s: ShiftView; actions: ShiftActions; isSelected: boolean; ended: boolean; nowBefore: boolean }) {
  return (
    <>
      {nowBefore && <NowRow />}
      <li>
        <button
          type="button"
          data-shift-id={s.id}
          data-day={shiftDate(s)}
          data-row=""
          draggable={s.status !== "cancelled" && !actions.selecting}
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_TYPE, s.id);
            e.dataTransfer.effectAllowed = "move";
            actions.onDragStart?.(s);
          }}
          onDragEnd={() => actions.onDragEnd?.()}
          onClick={(e) => (actions.selecting ? actions.onToggle?.(s, e.shiftKey) : actions.onOpen(s))}
          onContextMenu={(e) => {
            if (!actions.onMenu) return;
            e.preventDefault();
            actions.onMenu(s, e);
          }}
          aria-pressed={actions.selecting ? isSelected : undefined}
          className={cn(
            "hover:bg-muted/50 focus-visible:bg-muted/50 grid w-full grid-cols-[1fr_auto] items-center gap-x-stack gap-y-0.5 px-4 py-2.5 text-left text-sm focus-visible:-outline-offset-2 sm:grid-cols-[10rem_1fr_1fr_auto]",
            isSelected && "selected",
            s.draft && DRAFT_HATCH,
            // Ended rows use muted colors, not opacity, so their text keeps 4.5:1 (issue #72).
            ended && !isSelected && "bg-muted/40 text-muted-foreground",
            actions.pickedId === s.id && "ring-brand ring-2 ring-inset",
          )}
        >
          <span className={cn("font-medium whitespace-nowrap tabular-nums", s.status === "cancelled" && "text-muted-foreground line-through")}>
            {isSelected && <Check className="text-link mr-1 inline size-3.5" aria-hidden />}
            {formatRange(s)}
          </span>
          <span className="col-start-2 row-start-1 sm:hidden">
            <StatusBadge status={s.status} />
          </span>
          <span className="col-span-2 truncate sm:col-span-1">{s.providerName}</span>
          <span className={cn("col-span-2 truncate sm:col-span-1", s.scribeName ? "text-foreground sm:text-muted-foreground" : "text-status-open-foreground")}>{s.scribeName ?? "No scribe"}</span>
          <span className="hidden items-center gap-inner sm:flex">
            {s.draft && <span className="text-status-draft-foreground text-xs font-semibold">Draft</span>}
            <StatusBadge status={s.status} />
          </span>
          <span className="sr-only">: {shiftDetails(s)}</span>
        </button>
      </li>
    </>
  );
}

export function DayView({
  date,
  shifts,
  sites,
  closures,
  actions,
  onAdd,
  onDropSite,
  extra,
  busy,
}: {
  date: string;
  shifts: ShiftView[];
  sites: { id: string; name: string }[];
  closures?: ClosureView[];
  actions: ShiftActions;
  onAdd: () => void;
  onDropSite: (shiftId: string, siteId: string) => void;
  extra?: React.ReactNode;
  busy?: boolean;
}) {
  const dayClosures = closuresOn(closures, date);
  const nowMs = actions.nowMs ?? Date.now();
  const isToday = date === todayLocal();
  if (!shifts.length) {
    return (
      <div className="bg-card rounded-card border">
        <ClosureTags closures={dayClosures} />
        {extra}
        <EmptyState
          icon={CalendarPlus}
          title="No shifts this day"
          action={
            <Button variant="outline" onClick={onAdd}>
              <Plus /> Add shift
            </Button>
          }
        />
        <div className="flex justify-center pb-6 empty:hidden">
          <SetupLink step="sites" />
        </div>
      </div>
    );
  }
  const bySite = new Map<string, ShiftView[]>();
  for (const s of shifts) bySite.set(s.siteId, [...(bySite.get(s.siteId) ?? []), s]);
  // While dragging, every Site is a target, so show the empty ones too (collapsed when idle).
  const allSites = [...sites].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className={cn("space-y-4 transition-opacity", busy && "opacity-60")} aria-busy={busy || undefined} data-shift-grid>
      {(dayClosures.length > 0 || extra) && (
        <div className="bg-card rounded-card border pb-1.5">
          <ClosureTags closures={dayClosures} />
          {extra}
        </div>
      )}
      {allSites
        .filter((s) => bySite.has(s.id))
        .map((s) => (
          <SiteSection key={s.id} site={s.name} siteId={s.id} list={bySite.get(s.id)!} actions={actions} onDropSite={onDropSite} nowMs={nowMs} isToday={isToday} />
        ))}
      {allSites.some((s) => !bySite.has(s.id)) && (
        <details className="text-sm">
          <summary className="text-muted-foreground cursor-pointer">Other sites (drop a shift on one to move it there)</summary>
          <div className="mt-2 space-y-2">
            {allSites
              .filter((s) => !bySite.has(s.id))
              .map((s) => (
                <SiteSection key={s.id} site={s.name} siteId={s.id} list={[]} actions={actions} onDropSite={onDropSite} nowMs={nowMs} isToday={false} />
              ))}
          </div>
        </details>
      )}
    </div>
  );
}

// ---- Timeline (SCH10) ----------------------------------------------------------

export type TimelineGroup = "provider" | "scribe" | "site";

const roundHours = (h: number) => Math.round(h * 10) / 10;

/** Fraction of today gone, for the now line in today's column (CLV10). */
function dayFraction(nowMs: number) {
  const [h, m] = localTime(new Date(nowMs), orgZone()).split(":").map(Number) as [number, number];
  return (h * 60 + m) / (24 * 60);
}

function TimelineCell({
  date,
  rowId,
  list,
  closed,
  actions,
  onDrop,
  show,
  drop: dropState,
}: {
  date: string;
  rowId: string;
  list: ShiftView[];
  closed: boolean;
  actions: ShiftActions;
  onDrop: (shiftId: string) => void;
  show: "site" | "provider";
  drop?: DropState | null;
}) {
  const drop = useDrop(onDrop);
  const isToday = date === todayLocal();
  return (
    <td {...drop.props} className={cn("relative h-12 border-l p-0.5 align-top", closed && "bg-muted/60", isToday && "bg-brand/[0.04]", dropClasses(dropState, drop.over))}>
      {isToday && actions.nowMs !== undefined && (
        <span aria-hidden className="bg-destructive/70 pointer-events-none absolute inset-y-0 z-sticky w-px" style={{ left: `${dayFraction(actions.nowMs) * 100}%` }} />
      )}
      <div className="flex flex-col gap-0.5" data-day={date}>
        {list.map((s) => (
          <ShiftChip key={s.id} shift={s} actions={actions} compact={show} row={rowId} />
        ))}
        {closed && !list.length && <span className="text-muted-foreground text-xs">Closed</span>}
      </div>
    </td>
  );
}

/** Shadows on the edges that have more to scroll to (CLV5). */
function useScrollShadows() {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setEdges({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);
  return { ref, edges };
}

/**
 * One row per Provider (or per Scribe, plus an "Open" row) across the week, so coverage holes stand
 * out. Columns share the width (CLV5), so all seven days fit beside the Open shifts panel; when they
 * can't, the provider column stays pinned and the edges show a shadow.
 */
export function TimelineView({
  weekStart,
  shifts,
  group,
  rows,
  closures,
  actions,
  onDrop,
  dropState,
  hideWeekends,
  busy,
}: {
  weekStart: string;
  shifts: ShiftView[];
  group: TimelineGroup;
  /** Every Provider (or Scribe) to show, even with no Shifts this week. */
  rows: { id: string; name: string; siteIds?: string[] }[];
  closures?: ClosureView[];
  actions: ShiftActions;
  /** rowId is a Scribe id, or null for the Open row, in the Scribe timeline; the Site id in the Site timeline; the Provider id otherwise. */
  onDrop: (shiftId: string, date: string, rowId: string | null) => void;
  dropState?: (date: string, rowId: string) => DropState | null;
  hideWeekends?: boolean;
  busy?: boolean;
}) {
  const all = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const days = hideWeekends ? all.slice(0, 5) : all;
  const keyOf = (s: ShiftView) => (group === "provider" ? s.providerId : group === "site" ? s.siteId : s.status === "open" ? "__open" : (s.scribeId ?? "__open"));
  const cells = new Map<string, ShiftView[]>();
  for (const s of shifts) {
    const k = `${keyOf(s)}|${shiftDate(s)}`;
    cells.set(k, [...(cells.get(k) ?? []), s]);
  }
  const withShifts = new Set(shifts.map(keyOf));
  const allRows = group === "scribe" ? [{ id: "__open", name: "Open shifts" }, ...rows] : rows;
  // Rows with Shifts first, then the rest, so the week's work is at the top.
  const ordered = [...allRows.filter((r) => withShifts.has(r.id)), ...allRows.filter((r) => !withShifts.has(r.id))];
  const isClosed = (rowId: string, date: string) => group === "provider" && (closures ?? []).some((c) => c.siteId === null && closureCovers(c, { date, siteId: "", providerId: rowId }));
  const { ref, edges } = useScrollShadows();
  const today = todayLocal();
  const dayTotals = new Map<string, { count: number; hours: number; open: number }>();
  let weekHours = 0;
  for (const s of shifts) {
    if (s.status === "cancelled") continue;
    const d = shiftDate(s);
    if (!days.includes(d)) continue;
    const h = (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 3_600_000;
    const t = dayTotals.get(d) ?? { count: 0, hours: 0, open: 0 };
    t.count += 1;
    t.hours += h;
    if (s.status === "open") t.open += 1;
    dayTotals.set(d, t);
    weekHours += h;
  }
  return (
    <div className={cn("bg-card relative rounded-card border transition-opacity", busy && "opacity-60")} aria-busy={busy || undefined}>
      <div ref={ref} className="overflow-x-auto" data-shift-grid tabIndex={edges.right || edges.left ? 0 : undefined} aria-label={edges.right || edges.left ? "Timeline, scrolls sideways" : undefined} role={edges.right || edges.left ? "region" : undefined}>
        <table className="w-full min-w-[42rem] table-fixed border-collapse text-sm">
          <colgroup>
            <col className="w-28 lg:w-36" />
            {days.map((d) => (
              <col key={d} />
            ))}
            <col className="w-12" />
          </colgroup>
          <thead>
            <tr className="border-b">
              <th scope="col" className="bg-card sticky left-0 z-sticky px-3 py-2 text-left text-xs font-medium">
                {group === "provider" ? "Provider" : group === "site" ? "Site" : "Scribe"}
              </th>
              {days.map((d) => (
                <th key={d} scope="col" aria-current={d === today ? "date" : undefined} className={cn("border-l px-2 py-2 text-left text-xs font-medium", d === today && "text-brand font-semibold")}>
                  {formatDay(d, { weekday: "short", day: "numeric" })}
                  {d === today && <span className="sr-only"> (today)</span>}
                  {closuresOn(closures, d).some((c) => !c.providerId) && <CalendarOff className="text-muted-foreground ml-1 inline size-3" aria-label="Holiday or closure" />}
                </th>
              ))}
              <th scope="col" className="border-l px-2 py-2 text-right text-xs font-medium">
                Hours
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {ordered.map((r) => {
              const rowShifts = shifts.filter((s) => keyOf(s) === r.id && s.status !== "cancelled");
              const hours = rowShifts.reduce((h, s) => h + (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 3_600_000, 0);
              const gaps = group !== "scribe" ? rowShifts.filter((s) => s.status === "open").length : 0;
              return (
                <tr key={r.id} className={cn(r.id === "__open" && "bg-status-open")}>
                  <th scope="row" className="bg-card sticky left-0 z-sticky px-3 py-1.5 text-left font-medium">
                    <span className="block truncate">{r.name}</span>
                    {gaps > 0 && <span className="text-status-open-foreground block text-xs font-normal">{gaps} uncovered</span>}
                  </th>
                  {days.map((d) => (
                    <TimelineCell
                      key={d}
                      date={d}
                      rowId={r.id}
                      list={cells.get(`${r.id}|${d}`) ?? []}
                      closed={isClosed(r.id, d)}
                      actions={actions}
                      onDrop={(id) => onDrop(id, d, r.id === "__open" ? null : r.id)}
                      show={group === "provider" ? "site" : "provider"}
                      drop={dropState?.(d, r.id)}
                    />
                  ))}
                  <td className="text-muted-foreground border-l px-2 text-right text-xs tabular-nums">{hours ? roundHours(hours) : ""}</td>
                </tr>
              );
            })}
          </tbody>
          {/* Day totals (C1): shifts and hours per day, with what is still open, like the totals row in 7shifts and Square. */}
          <tfoot className="border-t-2">
            <tr data-day-totals>
              <th scope="row" className="bg-card sticky left-0 z-sticky px-3 py-2 text-left text-xs font-medium">
                Day totals
              </th>
              {days.map((d) => {
                const t = dayTotals.get(d);
                return (
                  <td key={d} className="text-muted-foreground border-l px-2 py-2 align-top text-xs tabular-nums">
                    {t?.count ? (
                      <>
                        <span className="text-foreground block font-medium">
                          {t.count} {t.count === 1 ? "shift" : "shifts"} · {roundHours(t.hours)} h
                        </span>
                        {t.open > 0 && <span className="text-status-open-foreground block">{t.open} open</span>}
                      </>
                    ) : (
                      <span aria-label="No shifts">–</span>
                    )}
                  </td>
                );
              })}
              <td className="text-foreground border-l px-2 py-2 text-right text-xs font-medium tabular-nums">{weekHours ? roundHours(weekHours) : ""}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {edges.left && <span aria-hidden className="pointer-events-none absolute inset-y-0 left-28 w-4 bg-gradient-to-r from-black/10 to-transparent lg:left-36" />}
      {edges.right && <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-4 rounded-r-card bg-gradient-to-l from-black/10 to-transparent" />}
    </div>
  );
}

