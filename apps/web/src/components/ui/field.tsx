import * as React from "react";
import { AlertCircle, Minus, Plus, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/components/ui/info-tip";
import { formatPhone, tidyEmail, tidyName } from "@/lib/format-input";
import { markEdited } from "@/components/ui/dialog";

/**
 * One way to lay out a form field: label, the control, and an error under it.
 *
 *   <Field label="Re-announce after" hint="Example: 24 for once a day." error={errors.hours}>
 *     {(p) => <NumberField {...p} unit="h" min={1} value={hours} onValueChange={setHours} />}
 *   </Field>
 *
 * - FRM5: mark only optional fields, always the same way ("Optional" after the label).
 * - FRM6: the error sits under the field, the control gets aria-invalid and aria-describedby, and
 *   `focusFirstError(form)` moves focus to the first problem after a failed save.
 * - `hint` is a tip beside the label. `note` shows under the field: only for a consequence, a privacy
 *   notice or a control (Reset), never for help people can act without.
 * The child can be a render function (gets id, aria-describedby, aria-invalid) or one element, which
 * gets the same props cloned in.
 */
export interface FieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

export function Field({
  label,
  hint,
  note,
  error,
  optional,
  id: idProp,
  className,
  labelClassName,
  children,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  note?: React.ReactNode;
  error?: React.ReactNode;
  optional?: boolean;
  id?: string;
  className?: string;
  labelClassName?: string;
  children: React.ReactElement | ((p: FieldControlProps) => React.ReactNode);
}) {
  const auto = React.useId();
  const id = idProp ?? auto;
  const hintId = hint ? `${id}-hint` : undefined;
  const noteId = note ? `${id}-note` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const control: FieldControlProps = {
    id,
    "aria-describedby": [errorId, noteId, hintId].filter(Boolean).join(" ") || undefined,
    ...(error ? { "aria-invalid": true as const } : {}),
  };
  const content =
    typeof children === "function"
      ? children(control)
      : React.cloneElement(children as React.ReactElement<Record<string, unknown>>, {
          ...control,
          "aria-describedby": [control["aria-describedby"], (children.props as Record<string, string | undefined>)["aria-describedby"]]
            .filter(Boolean)
            .join(" ") || undefined,
        });
  return (
    <div data-slot="field" data-invalid={error ? true : undefined} className={cn("grid gap-1.5", className)}>
      <div className={cn("flex items-center gap-1", labelClassName)}>
        <label htmlFor={id} className="flex items-baseline gap-2 text-sm font-medium">
          {label}
          {optional && <span className="text-muted-foreground text-xs font-normal">Optional</span>}
        </label>
        {hint && <InfoTip id={hintId}>{hint}</InfoTip>}
      </div>
      {content}
      {error && (
        <p id={errorId} className="text-destructive flex items-start gap-1.5 text-sm leading-normal">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      )}
      {note && (
        <div id={noteId} className="text-muted-foreground text-xs leading-normal empty:hidden">
          {note}
        </div>
      )}
    </div>
  );
}

/** FRM6: after a failed save, put focus on the first field that is marked invalid. */
export function focusFirstError(root: ParentNode | null | undefined = document) {
  requestAnimationFrame(() => {
    const el = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
    el?.focus();
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
}

const box =
  "border-input bg-background flex h-9 w-full min-w-0 items-center rounded-md border text-sm transition-colors pointer-coarse:h-11 pointer-coarse:text-base has-[:disabled]:opacity-50 has-[[aria-invalid=true]]:border-destructive";
const bare = "placeholder:text-muted-foreground h-full min-w-0 flex-1 bg-transparent px-3 outline-none disabled:cursor-not-allowed";

/**
 * FRM8: a number field with its unit inside ("24 h", "30 min") and − / + steppers on touch screens.
 * FRM1: opens the number keyboard (decimal when `step` allows fractions).
 */
export function NumberField({
  value,
  onValueChange,
  unit,
  min,
  max,
  step = 1,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange" | "type" | "min" | "max" | "step"> & {
  value: number | "" | null | undefined;
  onValueChange: (v: number | "") => void;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
}) {
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
  const bump = (d: number) => {
    const base = typeof value === "number" ? value : (min ?? 0);
    onValueChange(clamp(Math.round((base + d) * 1000) / 1000));
  };
  const stepper = "text-muted-foreground hover:text-foreground hidden size-11 shrink-0 items-center justify-center pointer-coarse:inline-flex disabled:opacity-40";
  return (
    <div className={cn(box, className)}>
      <button type="button" tabIndex={-1} aria-hidden className={stepper} disabled={props.disabled || (min != null && typeof value === "number" && value <= min)} onClick={(e) => (markEdited(e.currentTarget), bump(-step))}>
        <Minus className="size-4" />
      </button>
      <input
        type="number"
        inputMode={Number.isInteger(step) ? "numeric" : "decimal"}
        enterKeyHint="next"
        min={min}
        max={max}
        step={step}
        value={value ?? ""}
        onChange={(e) => onValueChange(e.target.value === "" ? "" : Number(e.target.value))}
        className={cn(bare, "tabular-nums [appearance:textfield] pointer-coarse:text-center [&::-webkit-inner-spin-button]:appearance-none")}
        {...props}
      />
      {unit && (
        <span aria-hidden className="text-muted-foreground pr-3 text-sm whitespace-nowrap pointer-coarse:pr-0">
          {unit}
        </span>
      )}
      <button type="button" tabIndex={-1} aria-hidden className={stepper} disabled={props.disabled || (max != null && typeof value === "number" && value >= max)} onClick={(e) => (markEdited(e.currentTarget), bump(step))}>
        <Plus className="size-4" />
      </button>
    </div>
  );
}

type TextProps = Omit<React.ComponentProps<"input">, "value" | "onChange"> & {
  value: string;
  onValueChange: (v: string) => void;
};

function TidyInput({ tidy, className, onBlur, value, onValueChange, ...props }: TextProps & { tidy: (s: string) => string }) {
  return (
    <div className={cn(box, className)}>
      <input
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        onBlur={(e) => {
          const t = tidy(e.target.value);
          if (t !== e.target.value) onValueChange(t);
          onBlur?.(e);
        }}
        className={bare}
        {...props}
      />
    </div>
  );
}

/** FRM1, FRM2, FRM18: phone keyboard, autofill, and (555) 010-0100 formatting on blur. */
export function PhoneInput(props: TextProps) {
  return <TidyInput type="tel" inputMode="tel" autoComplete="tel" enterKeyHint="next" tidy={formatPhone} {...props} />;
}
/** FRM1, FRM2, FRM18: email keyboard, autofill, no stray spaces or capitals. */
export function EmailInput(props: TextProps) {
  return <TidyInput type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} enterKeyHint="next" tidy={tidyEmail} {...props} />;
}
/** FRM2, FRM18: name autofill, capitals tidied on blur. */
export function NameInput(props: TextProps) {
  return <TidyInput type="text" autoComplete="name" autoCapitalize="words" enterKeyHint="next" tidy={tidyName} {...props} />;
}

/**
 * FRM17: one search box that filters as you type (debounced), with a clear button. FRM3: the phone
 * keyboard shows Search.
 */
export function SearchField({
  value,
  onValueChange,
  delay = 150,
  label = "Search",
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange"> & {
  value: string;
  onValueChange: (v: string) => void;
  delay?: number;
  /** Accessible name when there is no visible label. */
  label?: string;
}) {
  const [text, setText] = React.useState(value);
  const cb = React.useRef(onValueChange);
  cb.current = onValueChange;
  React.useEffect(() => setText(value), [value]);
  React.useEffect(() => {
    if (text === value) return;
    const t = window.setTimeout(() => cb.current(text), delay);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, delay]);
  return (
    <div role="search" className={cn(box, "pl-2.5", className)}>
      <Search className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <input
        type="search"
        enterKeyHint="search"
        aria-label={props["aria-labelledby"] || props.id ? undefined : label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && text) {
            e.preventDefault();
            e.stopPropagation();
            setText("");
            cb.current("");
          }
        }}
        className={cn(bare, "pl-2 [&::-webkit-search-cancel-button]:hidden")}
        {...props}
      />
      {text && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            setText("");
            cb.current("");
          }}
          className="text-muted-foreground hover:text-foreground inline-flex size-8 shrink-0 items-center justify-center pointer-coarse:size-11"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}
