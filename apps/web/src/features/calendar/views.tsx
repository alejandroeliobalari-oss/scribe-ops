/** Week and day views of the Shift calendar. Owned by workstream: Shift calendar and weekly patterns. */
import { Plus, Repeat } from "lucide-react";
import type { ShiftView } from "@scribe-ops/shared";
import { addDays } from "@scribe-ops/shared";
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

function ShiftChip({ shift, onOpen }: { shift: ShiftView; onOpen: (s: ShiftView) => void }) {
  const open = shift.status === "open";
  const cancelled = shift.status === "cancelled";
  return (
    <button
      type="button"
      onClick={() => onOpen(shift)}
      className={cn(
        "bg-card hover:border-ring/40 focus-visible:ring-ring/50 w-full rounded-md border px-2 py-1.5 text-left text-xs outline-none focus-visible:ring-[3px]",
        open && "border-warning/50 bg-warning/5",
        cancelled && "opacity-60",
      )}
    >
      <div className={cn("flex items-center gap-1 font-medium", cancelled && "line-through")}>
        <span className="truncate">{formatRange(shift)}</span>
        {shift.patternId && <Repeat className="text-muted-foreground size-3 shrink-0" aria-label="From a weekly pattern" />}
      </div>
      <div className="truncate">{shift.providerName}</div>
      <div className="text-muted-foreground truncate">{shift.siteName}</div>
      <div className="mt-0.5 truncate">
        {open ? <span className="text-warning-foreground font-medium">Open</span> : cancelled ? "Cancelled" : shift.scribeName}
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
}: {
  weekStart: string;
  shifts: ShiftView[];
  onOpen: (s: ShiftView) => void;
  onAdd: (date: string) => void;
  onPickDay: (date: string) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const grouped = byDay(shifts);
  const today = todayLocal();
  return (
    <div className="grid gap-px overflow-hidden rounded-lg border bg-[var(--border)] md:grid-cols-7">
      {days.map((d) => {
        const list = grouped.get(d) ?? [];
        const open = list.filter((s) => s.status === "open").length;
        return (
          <section key={d} className="bg-background group flex min-h-24 flex-col md:min-h-80" aria-label={formatDay(d, { weekday: "long", month: "long", day: "numeric" })}>
            <header className="flex items-center justify-between border-b px-2 py-1.5">
              <button type="button" onClick={() => onPickDay(d)} className="flex items-baseline gap-1.5 text-sm hover:underline">
                <span className="text-muted-foreground text-xs uppercase">{formatDay(d, { weekday: "short" })}</span>
                <span className={cn("font-semibold", d === today && "bg-primary text-primary-foreground rounded px-1")}>{Number(d.slice(8))}</span>
              </button>
              <div className="flex items-center gap-1">
                {open > 0 && <span className="text-warning-foreground text-xs font-medium">{open} open</span>}
                <button
                  type="button"
                  onClick={() => onAdd(d)}
                  className="text-muted-foreground hover:text-foreground rounded p-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100"
                  aria-label={`Add shift on ${formatDay(d)}`}
                >
                  <Plus className="size-3.5" />
                </button>
              </div>
            </header>
            <div className="flex flex-col gap-1.5 p-1.5">
              {list.map((s) => <ShiftChip key={s.id} shift={s} onOpen={onOpen} />)}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export function DayView({ shifts, onOpen }: { shifts: ShiftView[]; onOpen: (s: ShiftView) => void }) {
  if (!shifts.length) return <p className="text-muted-foreground rounded-lg border p-6 text-center text-sm">No shifts this day.</p>;
  const bySite = new Map<string, ShiftView[]>();
  for (const s of shifts) bySite.set(s.siteName, [...(bySite.get(s.siteName) ?? []), s]);
  return (
    <div className="space-y-4">
      {[...bySite.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([site, list]) => (
        <section key={site} className="bg-card overflow-hidden rounded-lg border">
          <h2 className="bg-muted/50 border-b px-4 py-2 text-sm font-semibold">{site}</h2>
          <ul className="divide-y">
            {list.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s)}
                  className="hover:bg-muted/50 focus-visible:bg-muted/50 grid w-full grid-cols-[8rem_1fr_auto] items-center gap-3 px-4 py-2.5 text-left text-sm outline-none sm:grid-cols-[10rem_1fr_1fr_auto]"
                >
                  <span className={cn("font-medium whitespace-nowrap", s.status === "cancelled" && "line-through")}>{formatRange(s)}</span>
                  <span className="truncate">{s.providerName}</span>
                  <span className="text-muted-foreground hidden truncate sm:block">{s.scribeName ?? "No scribe"}</span>
                  <StatusBadge status={s.status} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
