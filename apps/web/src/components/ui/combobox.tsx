import * as React from "react";
import { Check, ChevronsUpDown, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { hidePopover, placeFloating, showPopover } from "@/lib/floating";
import { markEdited } from "@/components/ui/dialog";

/**
 * CMP10: a type-to-search picker for long lists (scribes, providers, sites). With 8 options or
 * fewer it renders the phone's own picker (a native select), which is quicker for short lists.
 * ARIA combobox with a listbox: type to filter, arrows move, Enter picks, Esc closes.
 *
 *   <Combobox id="scribe" value={scribeId} onValueChange={setScribeId}
 *     options={scribes.map((s) => ({ value: s.id, label: s.name, detail: s.homeSite }))}
 *     placeholder="Choose a scribe" />
 */
export interface ComboOption {
  value: string;
  label: string;
  /** Second line, e.g. site or division. Searched too. */
  detail?: string;
  disabled?: boolean;
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function Combobox({
  id,
  value,
  onValueChange,
  options,
  placeholder = "Choose one",
  emptyText = "Nothing matches",
  allowClear,
  disabled,
  invalid,
  nativeUpTo = 8,
  className,
  "aria-describedby": describedBy,
  "aria-label": ariaLabel,
}: {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: ComboOption[];
  placeholder?: string;
  emptyText?: string;
  /** Shows a clear button; picking it sets "". */
  allowClear?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  /** Lists this short or shorter use the native select. 0 always uses the search picker. */
  nativeUpTo?: number;
  className?: string;
  "aria-describedby"?: string;
  "aria-label"?: string;
}) {
  const autoId = React.useId();
  const inputId = id ?? autoId;
  const listId = `${inputId}-list`;
  const input = React.useRef<HTMLInputElement>(null);
  const list = React.useRef<HTMLUListElement>(null);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [active, setActive] = React.useState(0);
  const selected = options.find((o) => o.value === value);

  const shown = React.useMemo(() => {
    const q = norm(query.trim());
    if (!q) return options;
    return options.filter((o) => norm(`${o.label} ${o.detail ?? ""}`).includes(q));
  }, [options, query]);

  const openList = () => {
    if (disabled) return;
    setOpen(true);
    setActive(Math.max(0, shown.findIndex((o) => o.value === value)));
  };
  const closeList = () => {
    setOpen(false);
    setQuery("");
  };
  React.useLayoutEffect(() => {
    if (!list.current || !input.current) return;
    if (open) {
      showPopover(list.current);
      list.current.style.width = `${input.current.parentElement!.getBoundingClientRect().width}px`;
      placeFloating(list.current, input.current.parentElement!, "bottom-start", 4);
    } else hidePopover(list.current);
  }, [open, shown.length]);
  React.useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  if (options.length <= nativeUpTo) {
    return (
      <select
        id={inputId}
        value={value}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-label={ariaLabel}
        onChange={(e) => onValueChange(e.target.value)}
        className={cn(
          "border-input bg-background h-9 w-full rounded-md border px-3 text-sm pointer-coarse:h-11 pointer-coarse:text-base aria-invalid:border-destructive disabled:opacity-50",
          className,
        )}
      >
        {(allowClear || !selected) && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.detail ? `${o.label} (${o.detail})` : o.label}
          </option>
        ))}
      </select>
    );
  }

  const pick = (o: ComboOption | undefined) => {
    if (!o || o.disabled) return;
    markEdited(input.current);
    onValueChange(o.value);
    closeList();
  };

  return (
    <div
      className={cn(
        "border-input bg-background relative flex h-9 w-full items-center rounded-md border text-sm pointer-coarse:h-11",
        "has-[input[aria-invalid=true]]:border-destructive has-[input:disabled]:opacity-50",
        className,
      )}
    >
      <input
        ref={input}
        id={inputId}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        aria-label={ariaLabel}
        autoComplete="off"
        enterKeyHint="done"
        disabled={disabled}
        placeholder={selected ? selected.label : placeholder}
        value={open ? query : (selected?.label ?? "")}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          if (!open) setOpen(true);
        }}
        onFocus={(e) => e.currentTarget.select()}
        onClick={openList}
        onBlur={(e) => {
          if (!list.current?.contains(e.relatedTarget as Node)) closeList();
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open) openList();
            else setActive((a) => Math.min(shown.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Enter" && open) {
            e.preventDefault();
            pick(shown[active]);
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            e.stopPropagation();
            closeList();
          }
        }}
        className="placeholder:text-muted-foreground h-full min-w-0 flex-1 bg-transparent px-3 outline-none pointer-coarse:text-base"
      />
      {allowClear && value && !disabled ? (
        <button
          type="button"
          aria-label="Clear"
          onClick={() => {
            markEdited(input.current);
            onValueChange("");
            input.current?.focus();
          }}
          className="text-muted-foreground hover:text-foreground inline-flex size-8 shrink-0 items-center justify-center pointer-coarse:size-11"
        >
          <X className="size-4" />
        </button>
      ) : (
        <ChevronsUpDown className="text-muted-foreground pointer-events-none mr-2.5 size-4 shrink-0" aria-hidden />
      )}
      <ul
        ref={list}
        id={listId}
        role="listbox"
        popover="manual"
        tabIndex={-1}
        aria-label={ariaLabel ?? placeholder}
        className="bg-popover text-popover-foreground shadow-raised inset-auto m-0 max-h-72 overflow-y-auto rounded-md border p-1"
      >
        {shown.length === 0 && <li className="text-muted-foreground px-2 py-2 text-sm">{emptyText}</li>}
        {shown.map((o, i) => (
          <li
            key={o.value}
            id={`${listId}-${i}`}
            data-index={i}
            role="option"
            aria-selected={o.value === value}
            aria-disabled={o.disabled || undefined}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => pick(o)}
            onPointerMove={() => setActive(i)}
            className={cn(
              "flex cursor-pointer items-start gap-2 rounded-sm px-2 py-1.5 text-sm pointer-coarse:min-h-11 pointer-coarse:items-center",
              i === active && "bg-accent",
              o.disabled && "cursor-not-allowed opacity-50",
            )}
          >
            <Check className={cn("mt-0.5 size-4 shrink-0", o.value === value ? "opacity-100" : "opacity-0")} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block break-words">{o.label}</span>
              {o.detail && <span className="text-muted-foreground block text-xs">{o.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
