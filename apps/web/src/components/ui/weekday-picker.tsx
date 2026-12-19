import { cn } from "@/lib/utils";
import { markEdited } from "@/components/ui/dialog";

/**
 * FRM16: the seven days in one row of equal columns, with one-letter labels on narrow screens
 * (full names stay the accessible names). Days are 0 = Sunday … 6 = Saturday, like Date.getDay().
 */
const DAYS = [
  { short: "Sun", letter: "S", name: "Sunday" },
  { short: "Mon", letter: "M", name: "Monday" },
  { short: "Tue", letter: "T", name: "Tuesday" },
  { short: "Wed", letter: "W", name: "Wednesday" },
  { short: "Thu", letter: "T", name: "Thursday" },
  { short: "Fri", letter: "F", name: "Friday" },
  { short: "Sat", letter: "S", name: "Saturday" },
];

export function WeekdayPicker({
  value,
  onValueChange,
  weekStartsOn = 0,
  label = "Days",
  disabled,
  className,
}: {
  value: number[];
  onValueChange: (days: number[]) => void;
  weekStartsOn?: 0 | 1;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  const order = [...Array(7)].map((_, i) => (i + weekStartsOn) % 7);
  const toggle = (d: number) => onValueChange(value.includes(d) ? value.filter((x) => x !== d) : [...value, d].sort((a, b) => a - b));
  return (
    <div role="group" aria-label={label} className={cn("@container grid grid-cols-7 gap-1", className)}>
      {order.map((d) => {
        const on = value.includes(d);
        return (
          <button
            key={d}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={(e) => {
              markEdited(e.currentTarget);
              toggle(d);
            }}
            className={cn(
              "h-9 min-w-0 rounded-md border text-sm font-medium transition-colors pointer-coarse:h-11 disabled:opacity-50",
              on ? "selected-pill border-transparent" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <span aria-hidden className="@[22rem]:hidden">{DAYS[d]!.letter}</span>
            <span aria-hidden className="hidden @[22rem]:inline">{DAYS[d]!.short}</span>
            <span className="sr-only">{DAYS[d]!.name}</span>
          </button>
        );
      })}
    </div>
  );
}
