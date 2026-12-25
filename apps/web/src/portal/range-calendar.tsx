/**
 * POR11: pick time off on one calendar. Tap the first day, then the last; my shifts show as dots so
 * I can see what the request takes. Values are YYYY-MM-DD; `end` is "" for a single day.
 */
import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/utils";

const at = (d: string) => new Date(`${d}T12:00:00Z`);
const ymd = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export function RangeCalendar({
  start,
  end,
  min,
  marked,
  onChange,
  info,
}: {
  start: string;
  end: string;
  min: string;
  /** Days with one of my shifts. */
  marked: Set<string>;
  onChange: (range: { start: string; end: string }) => void;
  /** The rules, in a tip beside the hint. */
  info?: React.ReactNode;
}) {
  const first = start || min;
  const [month, setMonth] = useState(() => ({ y: at(first).getUTCFullYear(), m: at(first).getUTCMonth() }));
  const last = end || start;
  const lead = new Date(Date.UTC(month.y, month.m, 1)).getUTCDay();
  const days = new Date(Date.UTC(month.y, month.m + 1, 0)).getUTCDate();
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => ymd(month.y, month.m, i + 1))] as (string | null)[];
  const title = new Date(Date.UTC(month.y, month.m, 1)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const canBack = ymd(month.y, month.m, days) > min && ymd(month.y, month.m, 1) > min;
  const move = (n: number) => setMonth(({ y, m }) => ({ y: m + n < 0 ? y - 1 : m + n > 11 ? y + 1 : y, m: (m + n + 12) % 12 }));
  const pick = (d: string) => {
    if (!start || end || d < start) onChange({ start: d, end: "" });
    else onChange({ start, end: d === start ? "" : d });
  };
  const hint = !start ? "Tap your first day off." : !end ? "Tap your last day off, or keep it to one day." : "Tap a day to start again.";

  return (
    <div className="space-y-2" data-no-dirty>
      <div className="flex items-center justify-between gap-stack">
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Previous month" disabled={!canBack} onClick={() => move(-1)}>
          <ChevronLeft />
        </Button>
        <div className="text-sm font-medium" aria-live="polite">
          {title}
        </div>
        <Button type="button" size="icon-sm" variant="ghost" aria-label="Next month" onClick={() => move(1)}>
          <ChevronRight />
        </Button>
      </div>
      <div role="group" aria-label={`Days off, ${title}`} className="grid grid-cols-7 gap-0.5">
        {["S", "M", "T", "W", "T", "F", "S"].map((w, i) => (
          <div key={i} aria-hidden className="text-muted-foreground py-1 text-center text-xs font-medium">
            {w}
          </div>
        ))}
        {cells.map((d, i) => {
          if (!d) return <div key={`x${i}`} />;
          const disabled = d < min;
          const edge = d === start || d === last;
          const inside = !!start && d > start && d < last;
          const label = `${at(d).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })}${marked.has(d) ? ", you have a shift" : ""}`;
          return (
            <button
              key={d}
              type="button"
              disabled={disabled}
              aria-pressed={edge || inside}
              aria-label={label}
              onClick={() => pick(d)}
              className={cn(
                "relative flex min-h-11 flex-col items-center justify-center rounded-control text-sm tabular-nums transition-colors duration-fast",
                disabled ? "text-muted-foreground/50" : "hover:bg-accent",
                inside && "selected rounded-none",
                edge && "bg-brand text-brand-foreground hover:bg-brand",
              )}
            >
              {at(d).getUTCDate()}
              {marked.has(d) && <span aria-hidden className={cn("absolute bottom-1 size-1 rounded-pill", edge ? "bg-brand-foreground" : "bg-brand")} />}
            </button>
          );
        })}
      </div>
      <div className="text-muted-foreground flex items-center gap-1 text-xs">
        {hint}
        {info && <InfoTip>{info}</InfoTip>} {start && <span className="sr-only">{`Picked ${start}${end ? ` to ${end}` : ""}.`}</span>}
      </div>
    </div>
  );
}

