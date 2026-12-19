import * as React from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CountBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils";
import { chipRemove, typeLabel } from "./pro";

/**
 * PHO "bottom sheet for filters": a Filters button that opens one sheet with every filter, Apply
 * and Clear, and the chosen filters as removable chips beside the button.
 *
 *   <FilterSheet
 *     chips={[{ key: "site", label: "Central ED", onRemove: () => setSite("") }]}
 *     onApply={apply} onClear={clear}>
 *     <Field label="Site">…</Field>
 *   </FilterSheet>
 *
 * The filters inside are drafts: they take effect on Apply, so the page doesn't reload per tap.
 */
export interface FilterChip {
  key: string;
  label: React.ReactNode;
  onRemove: () => void;
}

export function FilterSheet({
  title = "Filters",
  chips,
  onApply,
  onClear,
  onOpen,
  children,
  className,
}: {
  title?: string;
  chips: FilterChip[];
  onApply: () => void;
  onClear: () => void;
  /** Called when the sheet opens: copy the live filters into the drafts here. */
  onOpen?: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          onOpen?.();
          setOpen(true);
        }}
      >
        <SlidersHorizontal /> {title}
        {chips.length > 0 && <CountBadge count={chips.length} tone="brand" label={`${chips.length} on`} />}
      </Button>
      <FilterChips chips={chips} />
      <Dialog open={open} onOpenChange={setOpen} dirty={false} aria-labelledby="filter-sheet-title">
        <DialogHeader>
          <DialogTitle id="filter-sheet-title">{title}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4">{children}</div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              onClear();
              setOpen(false);
            }}
          >
            Clear
          </Button>
          <Button
            onClick={() => {
              onApply();
              setOpen(false);
            }}
          >
            Apply
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

/** The chosen filters as chips with a remove button each. */
export function FilterChips({ chips }: { chips: FilterChip[] }) {
  if (chips.length === 0) return null;
  return (
    <ul className="contents" aria-label="Filters on">
      {chips.map((c) => (
        <li key={c.key} className={cn(typeLabel, "selected-pill rounded-pill inline-flex h-8 items-center gap-0.5 pr-0.5 pl-3 pointer-coarse:h-9")}>
          <span>{c.label}</span>
          <button
            type="button"
            onClick={c.onRemove}
            className={cn(chipRemove, "me-0 size-7 rounded-full text-current hover:bg-foreground/10 hover:text-current dark:text-current dark:hover:bg-foreground/10 pointer-coarse:size-8")}
          >
            <X className="size-3.5" aria-hidden />
            <span className="sr-only">Remove filter: {typeof c.label === "string" ? c.label : c.key}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
