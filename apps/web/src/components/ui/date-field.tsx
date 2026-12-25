import * as React from "react";
import { cn } from "@/lib/utils";
import { markEdited } from "@/components/ui/dialog";

/**
 * FRM13: one date field. The browser's own date picker (best on Android and iPhone), the weekday
 * written beside the date so a wrong day stands out ("Fri"), and one-tap shortcuts where asked for: Today,
 * Tomorrow and Next Monday. Value is YYYY-MM-DD, "" when empty.
 *
 *   <Field label="Date"><DateField value={date} onValueChange={setDate} /></Field>
 */
export function toYmd(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function fromYmd(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function dateShortcuts(now = new Date()) {
  const day = (n: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
    return toYmd(d);
  };
  // Next Monday: the Monday after today (a week ahead when today is Monday).
  const toMonday = ((8 - now.getDay()) % 7) || 7;
  return [
    { label: "Today", value: day(0) },
    { label: "Tomorrow", value: day(1) },
    { label: "Next Monday", value: day(toMonday) },
  ];
}

/** "Fri" for 2026-12-18, "" for an empty or partial value. */
export function weekdayOf(ymd: string) {
  const d = fromYmd(ymd);
  return d ? d.toLocaleDateString("en-US", { weekday: "short" }) : "";
}

export function DateField({
  value,
  onValueChange,
  shortcuts = false,
  min,
  max,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: string;
  onValueChange: (v: string) => void;
  /** Offer Today / Tomorrow / Next Monday, for picking one coming day. Those outside min and max are left out. */
  shortcuts?: boolean;
  min?: string;
  max?: string;
}) {
  const weekday = weekdayOf(value);
  const chips = shortcuts ? dateShortcuts().filter((c) => (!min || c.value >= min) && (!max || c.value <= max)) : [];
  return (
    <div data-slot="date-field" className={cn("grid gap-1.5", className)}>
      <div className="border-input bg-background flex h-9 w-full min-w-0 items-center rounded-md border text-sm pointer-coarse:h-11 pointer-coarse:text-base has-[:disabled]:opacity-50 has-[[aria-invalid=true]]:border-destructive">
        <input
          type="date"
          value={value}
          min={min}
          max={max}
          onChange={(e) => onValueChange(e.target.value)}
          className="h-full min-w-0 flex-1 bg-transparent px-3 tabular-nums outline-none"
          {...props}
        />
        {weekday && (
          <span aria-hidden className="text-muted-foreground pr-3 text-sm font-medium">
            {weekday}
          </span>
        )}
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Date shortcuts">
          {chips.map((c) => (
            <button
              key={c.label}
              type="button"
              disabled={props.disabled}
              aria-pressed={value === c.value}
              onClick={(e) => {
                markEdited(e.currentTarget);
                onValueChange(c.value);
              }}
              className="text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:selected-pill rounded-pill h-7 border px-2.5 text-xs font-medium aria-pressed:border-transparent pointer-coarse:h-9 disabled:opacity-50"
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
