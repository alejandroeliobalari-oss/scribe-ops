/** Week and day views of the Shift calendar. Owned by workstream: Shift calendar and weekly patterns. */
import { BadgeDollarSign, CalendarPlus, FileCheck2, Plus, Repeat } from "lucide-react";
import type { ShiftView } from "@scribe-ops/shared";
import { addDays, describeIncentive } from "@scribe-ops/shared";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatDay, formatRange, shiftDate, todayLocal } from "./lib";
import { StatusBadge } from "./parts";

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
  const perks = [s.incentiveCents ? describeIncentive(s) : null, s.precharted ? "precharted" : null].filter(Boolean).join(", ");
  return `${formatRange(s)}, ${s.providerName}, ${s.siteName}, ${who}${perks ? `, ${perks}` : ""}`;
}

function shiftPerks(s: ShiftView): string {
  return [s.incentiveCents ? describeIncentive(s) : null, s.precharted ? "precharted" : null].filter(Boolean).join(", ");
}

function ShiftChip({ shift, onOpen }: { shift: ShiftView; onOpen: (s: ShiftView) => void }) {
  const open = shift.status === "open";
  const cancelled = shift.status === "cancelled";
  return (
    <button
      type="button"
      onClick={() => onOpen(shift)}
      className={cn(
        "bg-card hover:border-foreground/25 focus-visible:ring-ring/50 w-full rounded-md border border-l-[3px] px-2 py-1.5 text-left text-xs outline-none transition-colors focus-visible:ring-[3px]",
        "border-l-success/70",
        open && "border-warning/50 border-l-warning bg-warning/5",
        cancelled && "bg-muted/60 border-l-muted-foreground/40 border-dashed text-muted-foreground",
      )}
    >
      <div className={cn("flex items-center gap-1 font-medium tabular-nums", cancelled && "line-through")}>
        <span className="truncate">{formatRange(shift)}</span>
        <span className="sr-only">, </span>
        {shift.patternId && <Repeat className="text-muted-foreground size-3 shrink-0" aria-hidden />}
        {shift.incentiveCents ? <BadgeDollarSign className="text-success size-3.5 shrink-0" aria-hidden /> : null}
        {shift.precharted && <FileCheck2 className="text-info size-3.5 shrink-0" aria-hidden />}
      </div>
      {/* The chip's own text is its accessible name, with hidden commas, so voice control matches what's on screen (WCAG 2.5.3). */}
      <div className="truncate">{shift.providerName}<span className="sr-only">, </span></div>
      <div className="text-muted-foreground truncate">{shift.siteName}<span className="sr-only">, </span></div>
      <div className="mt-0.5 truncate">
        {open ? <span className="text-warning-foreground font-medium">Open</span> : cancelled ? "Cancelled" : shift.scribeName}
        {open && <span className="sr-only">, no scribe</span>}
        {shiftPerks(shift) && <span className="sr-only">, {shiftPerks(shift)}</span>}
      </div>
    </button>
  );
}

export function WeekView({
  weekStart,
  shifts,
  onOpen,
  onAdd,
  onPickDay,
  busy,
}: {
  weekStart: string;
  shifts: ShiftView[];
  onOpen: (s: ShiftView) => void;
  onAdd: (date: string) => void;
  onPickDay: (date: string) => void;
  busy?: boolean;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const grouped = byDay(shifts);
  const today = todayLocal();
  return (
    <div
      aria-busy={busy || undefined}
      className={cn("grid gap-px overflow-hidden rounded-lg border bg-[var(--border)] transition-opacity md:grid-cols-7", busy && "opacity-60")}
    >
      {days.map((d) => {
        const list = grouped.get(d) ?? [];
        const open = list.filter((s) => s.status === "open").length;
        const isToday = d === today;
        const longDay = formatDay(d, { weekday: "long", month: "long", day: "numeric" });
        return (
          <section key={d} className="bg-background group flex flex-col md:min-h-80" aria-label={longDay}>
            <header className="flex items-center justify-between border-b px-2 py-1.5">
              <button
                type="button"
                onClick={() => onPickDay(d)}
                aria-current={isToday ? "date" : undefined}
                // Starts with the visible text ("Mon 14") so voice control users can say what they see (WCAG 2.5.3).
                aria-label={`${formatDay(d, { weekday: "short" })} ${Number(d.slice(8))}: open ${longDay} in day view`}
                className="focus-visible:ring-ring/50 -mx-1 flex items-baseline gap-1.5 rounded px-1 text-sm outline-none hover:underline focus-visible:ring-[3px]"
              >
                <span className="text-muted-foreground text-xs">{formatDay(d, { weekday: "short" })}</span>{" "}
                <span className={cn("font-semibold tabular-nums", isToday && "bg-primary text-primary-foreground rounded px-1")}>{Number(d.slice(8))}</span>
              </button>
              <div className="flex items-center gap-1">
                {open > 0 && <span className="text-warning-foreground text-xs font-medium">{open} open</span>}
                <button
                  type="button"
                  onClick={() => onAdd(d)}
                  className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 inline-flex size-7 items-center justify-center rounded-md opacity-100 outline-none focus-visible:opacity-100 focus-visible:ring-[3px] md:size-6 md:opacity-0 md:group-hover:opacity-100"
                  aria-label={`Add shift on ${longDay}`}
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
            </header>
            <div className="flex flex-col gap-1.5 p-1.5">
              {list.map((s) => <ShiftChip key={s.id} shift={s} onOpen={onOpen} />)}
              {list.length === 0 && <p className="text-muted-foreground px-1 py-0.5 text-xs md:sr-only">No shifts</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function DayView({ shifts, onOpen, onAdd, busy }: { shifts: ShiftView[]; onOpen: (s: ShiftView) => void; onAdd: () => void; busy?: boolean }) {
  if (!shifts.length) {
    return (
      <div className="bg-card rounded-lg border">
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
  for (const s of shifts) bySite.set(s.siteName, [...(bySite.get(s.siteName) ?? []), s]);
  return (
    <div className={cn("space-y-4 transition-opacity", busy && "opacity-60")} aria-busy={busy || undefined}>
      {[...bySite.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([site, list]) => (
        <section key={site} className="bg-card overflow-hidden rounded-lg border">
          <h3 className="bg-muted/50 flex items-center justify-between border-b px-4 py-2 text-sm font-semibold">
            {site}
            <span className="text-muted-foreground text-xs font-normal tabular-nums">
              {list.length} {list.length === 1 ? "shift" : "shifts"}
            </span>
          </h3>
          <ul className="divide-y">
            {list.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s)}
                  aria-label={shiftLabel(s)}
                  className="hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-ring/50 grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-inset sm:grid-cols-[10rem_1fr_1fr_auto]"
                >
                  <span className={cn("font-medium whitespace-nowrap tabular-nums", s.status === "cancelled" && "text-muted-foreground line-through")}>{formatRange(s)}</span>
                  <span className="col-start-2 row-start-1 sm:hidden"><StatusBadge status={s.status} /></span>
                  <span className="col-span-2 truncate sm:col-span-1">{s.providerName}</span>
                  <span className={cn("col-span-2 truncate sm:col-span-1", s.scribeName ? "text-foreground sm:text-muted-foreground" : "text-warning-foreground")}>
                    {s.scribeName ?? "No scribe"}
                  </span>
                  <span className="hidden sm:block"><StatusBadge status={s.status} /></span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
