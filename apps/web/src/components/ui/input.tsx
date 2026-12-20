import * as React from "react";
import { cn } from "@/lib/utils";
import { inputBox } from "./pro";

// "Sat, Dec 19", the app's day format. Local here (not lib/format) so the start-up kit file doesn't
// pull in the shared package (start-up size budget, docs/performance.md).
const dayFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const formatDate = (ymd: string) => dayFmt.format(new Date(`${ymd}T00:00:00Z`));

const PICKER_TYPES = new Set(["date", "time", "datetime-local"]);

/** "Sat, Dec 19" for a date, "9:00 AM" for a time, both for a date and time; "" when empty or partial. */
export function pickerText(type: string, value: string): string {
  const time = (hm: string) => {
    const m = /^(\d{2}):(\d{2})/.exec(hm);
    if (!m) return "";
    const h = Number(m[1]);
    return `${h % 12 || 12}:${m[2]}\u00a0${h < 12 ? "AM" : "PM"}`;
  };
  if (type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(value) ? formatDate(value) : "";
  if (type === "time") return time(value);
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  return m ? `${formatDate(m[1]!)}, ${time(m[2]!)}` : "";
}

/**
 * Text field. 16px text and 44px tall on touch screens, so phones don't zoom on focus (FRM4, ACC3).
 * Picks the right phone keyboard, autofill hint and action key from `type` when the caller didn't (FRM1 to FRM3).
 *
 * Date and time fields (references review F1): the browser's own picker stays (best on phones, and
 * tests can still fill it), but when the field isn't focused it reads the way Roster writes dates
 * everywhere else ("Sat, Dec 19", "9:00 AM") instead of "mm/dd/yyyy" and "--:-- --". Clicking
 * anywhere in it opens the picker on a computer.
 */
function Input({ className, type, inputMode, autoComplete, spellCheck, autoCapitalize, enterKeyHint, ...props }: React.ComponentProps<"input">) {
  const field = (extra?: string, overrides?: Partial<React.ComponentProps<"input">>) => (
    <input
      type={type}
      data-slot="input"
      inputMode={inputMode ?? (type === "number" ? "decimal" : undefined)}
      autoComplete={autoComplete ?? (type === "tel" ? "tel" : type === "email" ? "email" : undefined)}
      spellCheck={spellCheck ?? (type === "email" ? false : undefined)}
      autoCapitalize={autoCapitalize ?? (type === "email" ? "none" : undefined)}
      enterKeyHint={enterKeyHint ?? (type === "search" ? "search" : undefined)}
      className={cn(
        // React Bits Pro App UI field (docs/adr/0054); Roster's heights and phone text size on top.
        inputBox,
        "rounded-control h-control px-3 py-1 placeholder:text-neutral-900/66 dark:placeholder:text-neutral-100/66 dark:[color-scheme:dark] disabled:cursor-not-allowed",
        "pointer-coarse:h-touch pointer-coarse:text-lg",
        "aria-invalid:border-destructive",
        className,
        extra,
      )}
      {...props}
      {...overrides}
    />
  );
  if (!type || !PICKER_TYPES.has(type)) return field();
  return <PickerInput type={type} className={className} props={props} field={field} />;
}

function PickerInput({
  type,
  className,
  props,
  field,
}: {
  type: string;
  className?: string;
  props: React.ComponentProps<"input">;
  field: (extra?: string, overrides?: Partial<React.ComponentProps<"input">>) => React.ReactElement;
}) {
  // Uncontrolled fields (defaultValue) are tracked here so the written-out text follows them.
  const [typed, setTyped] = React.useState(String(props.defaultValue ?? ""));
  const value = props.value != null ? String(props.value) : typed;
  const text = pickerText(type, value);
  const empty = type === "time" ? "Pick a time" : "Pick a date";
  return (
    <span data-slot="picker-input" className={cn("relative grid w-full min-w-0", className)}>
      {field("w-full min-w-0 pointer-coarse:[&::-webkit-calendar-picker-indicator]:hidden [&:not(:focus):not(:disabled)]:text-transparent [&:not(:focus)]:selection:bg-transparent", {
        onInput: (e) => {
          setTyped(e.currentTarget.value);
          props.onInput?.(e);
        },
        onClick: (e) => {
          props.onClick?.(e);
          const el = e.currentTarget;
          // Computers only: phones already open their picker on a tap.
          if (!e.defaultPrevented && !el.disabled && !el.readOnly && window.matchMedia?.("(pointer: fine)").matches) {
            try {
              el.showPicker?.();
            } catch {
              /* Not allowed here (in a cross-origin frame, say): the field still works by typing. */
            }
          }
        },
      })}
      <span
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-y-0 left-3 right-9 flex items-center truncate text-sm tabular-nums pointer-coarse:text-lg",
          "[[data-slot=picker-input]:has(input:focus)>&]:hidden [[data-slot=picker-input]:has(input:disabled)>&]:hidden",
          !text && "text-neutral-900/66 dark:text-neutral-100/66",
        )}
      >
        {text || empty}
      </span>
    </span>
  );
}

export { Input };
