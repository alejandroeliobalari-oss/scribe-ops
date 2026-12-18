/**
 * Month view (CAL6): a compact month with each day's shift count and open count, for planning time
 * off and closures. Tap a day to open it.
 */
import { CalendarOff } from "lucide-react";
import { addDays, startOfWeek, type ClosureView, type ShiftView } from "@scribe-ops/shared";
import { cn } from "@/lib/utils";
import { formatDay, shiftDate, todayLocal } from "./lib";
import { closuresOn } from "./views";

/** First and last day shown for the month of `date` (whole weeks, Monday first). */
export function monthRange(date: string): { first: string; from: string; to: string } {
  const first = `${date.slice(0, 7)}-01`;
  const from = startOfWeek(first);
  const next = addDays(`${date.slice(0, 7)}-28`, 4).slice(0, 7);
  const last = addDays(`${next}-01`, -1);
  const to = addDays(startOfWeek(last), 6);
  return { first, from, to };
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function MonthView({ date, shifts, closures, onPickDay, busy }: { date: string; shifts: ShiftView[]; closures?: ClosureView[]; onPickDay: (date: string) => void; busy?: boolean }) {
  const { from, to } = monthRange(date);
  const month = date.slice(0, 7);
  const today = todayLocal();
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const counts = new Map<string, { total: number; open: number; draft: number }>();
  for (const s of shifts) {
    if (s.status === "cancelled") continue;
    const d = shiftDate(s);
    const c = counts.get(d) ?? { total: 0, open: 0, draft: 0 };
    c.total++;
    if (s.status === "open") c.open++;
    if (s.draft) c.draft++;
    counts.set(d, c);
  }
  return (
    <div className={cn("bg-card overflow-clip rounded-card border transition-opacity", busy && "opacity-60")} aria-busy={busy || undefined}>
      <div className="grid grid-cols-7 border-b" aria-hidden>
        {WEEKDAYS.map((w) => (
          <div key={w} className="text-muted-foreground px-2 py-1.5 text-xs font-medium">
            {w}
          </div>
        ))}
      </div>
      <ol className="grid grid-cols-7 gap-px bg-[var(--border)]" aria-label={`Shifts in ${formatDay(`${month}-01`, { month: "long", year: "numeric" })}`}>
        {days.map((d) => {
          const c = counts.get(d);
          const inMonth = d.slice(0, 7) === month;
          const closed = closuresOn(closures, d).filter((x) => !x.providerId);
          // The visible text stays in the name (WCAG 2.5.3); the rest is read after it.
          const more = `${c ? (c.draft ? `, ${c.draft} draft` : "") : ", no shifts"}${closed.length ? `, ${closed.map((x) => x.name).join(", ")}` : ""}`;
          return (
            <li key={d} className={cn("bg-card min-h-16 sm:min-h-20", !inMonth && "bg-muted/40")}>
              <button
                type="button"
                onClick={() => onPickDay(d)}
                aria-current={d === today ? "date" : undefined}
                className="hover:bg-accent flex size-full flex-col items-start gap-0.5 p-1.5 text-left text-xs"
              >
                <span className="sr-only">{`${formatDay(d, { weekday: "long" })}, ${formatDay(d, { month: "long" })} `}</span>
                <span className={cn("font-semibold tabular-nums", !inMonth && "text-muted-foreground", d === today && "bg-brand text-brand-foreground rounded-control px-1")}>{Number(d.slice(8))}</span>
                {c && (
                  <span className="tabular-nums">
                    {c.total}
                    <span className="max-sm:sr-only"> {c.total === 1 ? "shift" : "shifts"}</span>
                  </span>
                )}
                {c?.open ? (
                  <span className="text-status-open-foreground bg-status-open rounded-pill px-1.5 font-medium tabular-nums">
                    {c.open} open
                  </span>
                ) : null}
                {more && <span className="sr-only">{more}</span>}
                {closed.length > 0 && <CalendarOff className="text-muted-foreground mt-auto size-3.5" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
