/**
 * Week, day and timeline views of the Shift calendar. Owned by workstream 3: Calendar and scheduling.
 *
 * Shifts can be dragged (SCH1): to another day in the week view, to another Site in the day
 * view, and to another day or row (Provider or Scribe) in the timeline. In select mode a click
 * selects a Shift for bulk edit instead of opening it (SCH2). Drafts show dashed (SCH6) and
 * days a Closure covers are marked (SCH4, SCH5).
 */
import { useState } from "react";
import { BadgeDollarSign, CalendarOff, CalendarPlus, Check, FileCheck2, House, Plus, Repeat } from "lucide-react";
import type { ClosureView, ShiftView } from "@scribe-ops/shared";
import { addDays, closureCovers, describeClosure, describeIncentive } from "@scribe-ops/shared";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatDay, formatRange, shiftDate, todayLocal } from "./lib";
import { StatusBadge } from "./parts";

const DRAG_TYPE = "application/x-roster-shift";

function byDay(shifts: ShiftView[]) {
  const m = new Map<string, ShiftView[]>();
  for (const s of shifts) {
    const d = shiftDate(s);
    m.set(d, [...(m.get(d) ?? []), s]);
  }
  return m;
}

/** What a screen reader hears for one shift, since the chip's lines are visual. */
function shiftLabel(s: ShiftView) {
  const who = s.status === "open" ? "open, no scribe" : s.status === "cancelled" ? "cancelled" : `scribe ${s.scribeName}`;
  const perks = [s.incentiveCents ? describeIncentive(s) : null, s.precharted ? "precharted" : null, s.draft ? "draft, not published" : null].filter(Boolean).join(", ");
  return `${formatRange(s)}, ${s.providerName}, ${s.siteName}, ${who}${perks ? `, ${perks}` : ""}`;
}

/** Shared by every view: what clicking, selecting and dragging a Shift does. */
export interface ShiftActions {
  onOpen: (s: ShiftView) => void;
  /** Select mode: clicks toggle selection instead of opening. */
  selecting?: boolean;
  selected?: ReadonlySet<string>;
  onToggle?: (s: ShiftView) => void;
  /** Shift to point at, e.g. while its row in the Open shifts panel is hovered. */
  highlightId?: string | null;
  /** Assigned shifts a scribe posted for pickup → short label ("Posted"), so they read as unfilled too. */
  posted?: ReadonlyMap<string, string>;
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

function shiftPerks(s: ShiftView): string {
  return [s.incentiveCents ? describeIncentive(s) : null, s.precharted ? "precharted" : null, s.remote ? "remote" : null].filter(Boolean).join(", ");
}

function ShiftChip({ shift, actions, compact }: { shift: ShiftView; actions: ShiftActions; compact?: "site" | "provider" }) {
  const open = shift.status === "open";
  const cancelled = shift.status === "cancelled";
  const isSelected = actions.selected?.has(shift.id) ?? false;
  const highlighted = actions.highlightId === shift.id;
  const posted = !open && !cancelled ? actions.posted?.get(shift.id) : undefined;
  const click = () => (actions.selecting ? actions.onToggle?.(shift) : actions.onOpen(shift));
  return (
    <button
      type="button"
      data-shift-id={shift.id}
      onClick={click}
      draggable={!cancelled && !actions.selecting}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, shift.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      aria-pressed={actions.selecting ? isSelected : undefined}
      className={cn(
        "bg-card hover:border-foreground/25 focus-visible:ring-ring/50 relative w-full rounded-md border border-l-[3px] px-2 py-1.5 text-left text-xs outline-none transition-colors focus-visible:ring-[3px]",
        !cancelled && !actions.selecting && "cursor-grab active:cursor-grabbing",
        "border-l-success/70",
        open && "border-warning/50 border-l-warning bg-warning/5",
        cancelled && "bg-muted/60 border-l-muted-foreground/40 border-dashed text-muted-foreground",
        shift.draft && !cancelled && "border-dashed bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,var(--muted)_6px,var(--muted)_8px)]",
        posted && "border-info/50 border-l-info bg-info/5",
        isSelected && "ring-primary border-primary ring-2",
        highlighted && !isSelected && "ring-warning ring-2 ring-offset-1 ring-offset-background z-10",
      )}
    >
      {isSelected && (
        <span className="bg-primary text-primary-foreground absolute -top-1.5 -right-1.5 inline-flex size-4 items-center justify-center rounded-full" aria-hidden>
          <Check className="size-3" />
        </span>
      )}
      <div className={cn("flex items-center gap-1 font-medium tabular-nums", cancelled && "line-through")}>
        <span className="truncate">{formatRange(shift)}</span>
        <span className="sr-only">, </span>
        {shift.patternId && <Repeat className="text-muted-foreground size-3 shrink-0" aria-hidden />}
        {shift.incentiveCents ? <BadgeDollarSign className="text-success size-3.5 shrink-0" aria-hidden /> : null}
        {shift.precharted && <FileCheck2 className="text-info size-3.5 shrink-0" aria-hidden />}
        {shift.remote && <House className="text-muted-foreground size-3.5 shrink-0" aria-hidden />}
      </div>
      {/* The chip's own text is its accessible name, with hidden commas, so voice control users can say what they see (WCAG 2.5.3). */}
      {compact !== "site" && <div className="truncate">{shift.providerName}<span className="sr-only">, </span></div>}
      {compact !== "provider" && <div className="text-muted-foreground truncate">{shift.siteName}<span className="sr-only">, </span></div>}
      <div className="mt-0.5 flex items-center gap-1 truncate">
        <span className="truncate">
          {open ? <span className="text-warning-foreground font-medium">Open</span> : cancelled ? "Cancelled" : shift.scribeName}
          {open && <span className="sr-only">, no scribe</span>}
          {shiftPerks(shift) && <span className="sr-only">, {shiftPerks(shift)}</span>}
        </span>
        {posted && <span className="text-info-foreground ml-auto shrink-0 text-[10px] font-semibold tracking-wide uppercase"><span className="sr-only">, </span>{posted}</span>}
        {shift.draft && !cancelled && <span className="text-info-foreground ml-auto shrink-0 text-[10px] font-semibold tracking-wide uppercase"><span className="sr-only">, </span>Draft</span>}
      </div>
    </button>
  );
}

/** Closures covering a day for the Shifts shown (or for anyone when no Shift is there). */
export function closuresOn(closures: ClosureView[] | undefined, date: string) {
  return (closures ?? []).filter((c) => date >= c.startDate && date <= c.endDate);
}

function ClosureTags({ closures }: { closures: ClosureView[] }) {
  if (!closures.length) return null;
  return (
    <div className="flex flex-wrap gap-1 px-1.5 pt-1.5">
      {closures.map((c) => (
        <span key={c.id} className="bg-muted text-muted-foreground inline-flex max-w-full items-center gap-1 rounded px-1.5 py-0.5 text-[11px]" title={describeClosure(c)}>
          <CalendarOff className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{describeClosure(c)}</span>
        </span>
      ))}
    </div>
  );
}

function WeekDay({
  date,
  list,
  closures,
  actions,
  onAdd,
  onPickDay,
  onDropShift,
  extra,
}: {
  date: string;
  list: ShiftView[];
  closures: ClosureView[];
  actions: ShiftActions;
  onAdd: (date: string) => void;
  onPickDay: (date: string) => void;
  onDropShift: (shiftId: string, date: string) => void;
  extra?: React.ReactNode;
}) {
  const drop = useDrop((id) => onDropShift(id, date));
  const open = list.filter((s) => s.status === "open").length;
  const isToday = date === todayLocal();
  const longDay = formatDay(date, { weekday: "long", month: "long", day: "numeric" });
  return (
    <section {...drop.props} className={cn("bg-background group flex flex-col md:min-h-80", drop.over && "bg-primary/5 outline-primary outline-2 -outline-offset-2 outline-dashed")} aria-label={longDay}>
      <header className="flex items-center justify-between gap-1 border-b px-2 py-1.5">
        <button
          type="button"
          onClick={() => onPickDay(date)}
          aria-current={isToday ? "date" : undefined}
          // Starts with the visible text ("Mon 14") so voice control users can say what they see (WCAG 2.5.3).
          aria-label={`${formatDay(date, { weekday: "short" })} ${Number(date.slice(8))}: open ${longDay} in day view`}
          className="focus-visible:ring-ring/50 -mx-1 flex items-baseline gap-1.5 rounded px-1 text-sm outline-none hover:underline focus-visible:ring-[3px]"
        >
          <span className="text-muted-foreground text-xs">{formatDay(date, { weekday: "short" })}</span>{" "}
          <span className={cn("font-semibold tabular-nums", isToday && "bg-primary text-primary-foreground rounded px-1")}>{Number(date.slice(8))}</span>
        </button>
        <div className="flex items-center gap-1">
          {open > 0 && <span className="text-warning-foreground text-xs font-medium whitespace-nowrap">{open} open</span>}
          <button
            type="button"
            onClick={() => onAdd(date)}
            className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 inline-flex size-7 items-center justify-center rounded-md opacity-100 outline-none focus-visible:opacity-100 focus-visible:ring-[3px] md:size-6 md:opacity-0 md:group-hover:opacity-100"
            aria-label={`Add shift on ${longDay}`}
          >
            <Plus className="size-3.5" />
          </button>
        </div>
      </header>
      <ClosureTags closures={closures} />
      {extra}
      <div className="flex flex-col gap-1.5 p-1.5">
        {list.map((s) => <ShiftChip key={s.id} shift={s} actions={actions} />)}
        {list.length === 0 && <p className="text-muted-foreground px-1 py-0.5 text-xs md:sr-only">No shifts</p>}
      </div>
    </section>
  );
}

export function WeekView({
  weekStart,
  shifts,
  closures,
  actions,
  onAdd,
  onPickDay,
  onDropShift,
  dayExtra,
  busy,
}: {
  weekStart: string;
  shifts: ShiftView[];
  closures?: ClosureView[];
  actions: ShiftActions;
  onAdd: (date: string) => void;
  onPickDay: (date: string) => void;
  onDropShift: (shiftId: string, date: string) => void;
  /** Rendered under each day's header (e.g. time off). */
  dayExtra?: (date: string) => React.ReactNode;
  busy?: boolean;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const grouped = byDay(shifts);
  return (
    <div
      aria-busy={busy || undefined}
      className={cn("grid gap-px overflow-hidden rounded-lg border bg-[var(--border)] transition-opacity md:grid-cols-7", busy && "opacity-60")}
    >
      {days.map((d) => (
        <WeekDay
          key={d}
          date={d}
          list={grouped.get(d) ?? []}
          closures={closuresOn(closures, d)}
          actions={actions}
          onAdd={onAdd}
          onPickDay={onPickDay}
          onDropShift={onDropShift}
          extra={dayExtra?.(d)}
        />
      ))}
    </div>
  );
}

function SiteSection({ site, siteId, list, actions, onDropSite }: { site: string; siteId: string; list: ShiftView[]; actions: ShiftActions; onDropSite: (shiftId: string, siteId: string) => void }) {
  const drop = useDrop((id) => onDropSite(id, siteId));
  return (
    <section {...drop.props} className={cn("bg-card overflow-hidden rounded-lg border", drop.over && "outline-primary outline-2 outline-dashed")}>
      <h3 className="bg-muted/50 flex items-center justify-between border-b px-4 py-2 text-sm font-semibold">
        {site}
        <span className="text-muted-foreground text-xs font-normal tabular-nums">
          {list.length} {list.length === 1 ? "shift" : "shifts"}
        </span>
      </h3>
      <ul className="divide-y">
        {list.map((s) => {
          const isSelected = actions.selected?.has(s.id) ?? false;
          return (
            <li key={s.id}>
              <button
                type="button"
                draggable={s.status !== "cancelled" && !actions.selecting}
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_TYPE, s.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onClick={() => (actions.selecting ? actions.onToggle?.(s) : actions.onOpen(s))}
                aria-label={shiftLabel(s)}
                aria-pressed={actions.selecting ? isSelected : undefined}
                className={cn(
                  "hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-ring/50 grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-inset sm:grid-cols-[10rem_1fr_1fr_auto]",
                  isSelected && "bg-primary/10",
                  s.draft && "bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,var(--muted)_6px,var(--muted)_8px)]",
                )}
              >
                <span className={cn("font-medium whitespace-nowrap tabular-nums", s.status === "cancelled" && "text-muted-foreground line-through")}>
                  {isSelected && <Check className="text-primary mr-1 inline size-3.5" aria-hidden />}
                  {formatRange(s)}
                </span>
                <span className="col-start-2 row-start-1 sm:hidden"><StatusBadge status={s.status} /></span>
                <span className="col-span-2 truncate sm:col-span-1">{s.providerName}</span>
                <span className={cn("col-span-2 truncate sm:col-span-1", s.scribeName ? "text-foreground sm:text-muted-foreground" : "text-warning-foreground")}>
                  {s.scribeName ?? "No scribe"}
                </span>
                <span className="hidden items-center gap-1 sm:flex">
                  {s.draft && <span className="text-info-foreground text-[10px] font-semibold uppercase">Draft</span>}
                  <StatusBadge status={s.status} />
                </span>
              </button>
            </li>
          );
        })}
        {list.length === 0 && <li className="text-muted-foreground px-4 py-2.5 text-sm">Drop a shift here to move it to {site}.</li>}
      </ul>
    </section>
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
  if (!shifts.length) {
    return (
      <div className="bg-card rounded-lg border">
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
      </div>
    );
  }
  const bySite = new Map<string, ShiftView[]>();
  for (const s of shifts) bySite.set(s.siteId, [...(bySite.get(s.siteId) ?? []), s]);
  // While dragging, every Site is a target, so show the empty ones too (collapsed when idle).
  const allSites = [...sites].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className={cn("space-y-4 transition-opacity", busy && "opacity-60")} aria-busy={busy || undefined}>
      {(dayClosures.length > 0 || extra) && (
        <div className="bg-card rounded-lg border pb-1.5">
          <ClosureTags closures={dayClosures} />
          {extra}
        </div>
      )}
      {allSites
        .filter((s) => bySite.has(s.id))
        .map((s) => <SiteSection key={s.id} site={s.name} siteId={s.id} list={bySite.get(s.id)!} actions={actions} onDropSite={onDropSite} />)}
      {allSites.some((s) => !bySite.has(s.id)) && (
        <details className="text-sm">
          <summary className="text-muted-foreground cursor-pointer">Other sites (drop a shift on one to move it there)</summary>
          <div className="mt-2 space-y-2">
            {allSites.filter((s) => !bySite.has(s.id)).map((s) => <SiteSection key={s.id} site={s.name} siteId={s.id} list={[]} actions={actions} onDropSite={onDropSite} />)}
          </div>
        </details>
      )}
    </div>
  );
}

// ---- Timeline (SCH10) ----------------------------------------------------------

export type TimelineGroup = "provider" | "scribe";

function TimelineCell({ date, list, closed, actions, onDrop, show }: { date: string; list: ShiftView[]; closed: boolean; actions: ShiftActions; onDrop: (shiftId: string) => void; show: "site" | "provider" }) {
  const drop = useDrop(onDrop);
  return (
    <td
      {...drop.props}
      className={cn("h-12 min-w-28 border-l p-1 align-top", closed && "bg-muted/60", drop.over && "bg-primary/10 outline-primary outline-2 -outline-offset-2 outline-dashed", date === todayLocal() && "bg-primary/[0.03]")}
    >
      <div className="flex flex-col gap-1">
        {list.map((s) => <ShiftChip key={s.id} shift={s} actions={actions} compact={show} />)}
        {closed && !list.length && <span className="text-muted-foreground text-[11px]">Closed</span>}
      </div>
    </td>
  );
}

/**
 * One row per Provider (or per Scribe, plus an "Open" row) across the week, so coverage
 * holes stand out. Dragging moves a Shift to another day; in the Scribe timeline, to
 * another row as well, which reassigns it.
 */
export function TimelineView({
  weekStart,
  shifts,
  group,
  rows,
  closures,
  actions,
  onDrop,
  busy,
}: {
  weekStart: string;
  shifts: ShiftView[];
  group: TimelineGroup;
  /** Every Provider (or Scribe) to show, even with no Shifts this week. */
  rows: { id: string; name: string; siteIds?: string[] }[];
  closures?: ClosureView[];
  actions: ShiftActions;
  /** rowId is a Scribe id, or null for the Open row, in the Scribe timeline; the Provider id otherwise. */
  onDrop: (shiftId: string, date: string, rowId: string | null) => void;
  busy?: boolean;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const keyOf = (s: ShiftView) => (group === "provider" ? s.providerId : s.status === "open" ? "__open" : (s.scribeId ?? "__open"));
  const cells = new Map<string, ShiftView[]>();
  for (const s of shifts) {
    const k = `${keyOf(s)}|${shiftDate(s)}`;
    cells.set(k, [...(cells.get(k) ?? []), s]);
  }
  const withShifts = new Set(shifts.map(keyOf));
  const allRows = group === "scribe" ? [{ id: "__open", name: "Open shifts" }, ...rows] : rows;
  // Rows with Shifts first, then the rest, so the week's work is at the top.
  const ordered = [...allRows.filter((r) => withShifts.has(r.id)), ...allRows.filter((r) => !withShifts.has(r.id))];
  const isClosed = (rowId: string, date: string) =>
    group === "provider" && (closures ?? []).some((c) => c.siteId === null && closureCovers(c, { date, siteId: "", providerId: rowId }));
  return (
    <div className={cn("bg-card overflow-x-auto rounded-lg border transition-opacity", busy && "opacity-60")} aria-busy={busy || undefined}>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b">
            <th scope="col" className="bg-card sticky left-0 z-10 min-w-36 px-3 py-2 text-left text-xs font-medium">
              {group === "provider" ? "Provider" : "Scribe"}
            </th>
            {days.map((d) => (
              <th key={d} scope="col" className={cn("border-l px-2 py-2 text-left text-xs font-medium", d === todayLocal() && "text-primary")}>
                {formatDay(d, { weekday: "short", day: "numeric" })}
                {closuresOn(closures, d).some((c) => !c.providerId) && <CalendarOff className="text-muted-foreground ml-1 inline size-3" aria-label="Holiday or closure" />}
              </th>
            ))}
            <th scope="col" className="border-l px-2 py-2 text-right text-xs font-medium">Hours</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {ordered.map((r) => {
            const rowShifts = shifts.filter((s) => keyOf(s) === r.id && s.status !== "cancelled");
            const hours = rowShifts.reduce((h, s) => h + (Date.parse(s.endsAt) - Date.parse(s.startsAt)) / 3_600_000, 0);
            const gaps = group === "provider" ? rowShifts.filter((s) => s.status === "open").length : 0;
            return (
              <tr key={r.id} className={cn(r.id === "__open" && "bg-warning/5")}>
                <th scope="row" className="bg-card sticky left-0 z-10 px-3 py-1.5 text-left font-medium">
                  <span className="block truncate">{r.name}</span>
                  {gaps > 0 && <span className="text-warning-foreground block text-xs font-normal">{gaps} uncovered</span>}
                </th>
                {days.map((d) => (
                  <TimelineCell
                    key={d}
                    date={d}
                    list={cells.get(`${r.id}|${d}`) ?? []}
                    closed={isClosed(r.id, d)}
                    actions={actions}
                    onDrop={(id) => onDrop(id, d, r.id === "__open" ? null : r.id)}
                    show={group === "provider" ? "site" : "provider"}
                  />
                ))}
                <td className="text-muted-foreground border-l px-2 text-right text-xs tabular-nums">{hours ? Math.round(hours * 10) / 10 : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

