/**
 * The Metrics date range (DAT2, REP5): presets, one "custom range" button that opens both dates
 * together, and Compare with last year, pinned under the page header while you scroll.
 */
import * as React from "react";
import { CalendarRange } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDateRange } from "@/lib/format";
import { todayLocal } from "@/features/directory/shared";

export type Range = { from: string; to: string };

export const shiftDays = (date: string, n: number) => {
  const [y, m, d] = date.split("-").map(Number);
  const x = new Date(y!, m! - 1, d! + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

/** Days in a range, both ends counted. */
export const rangeDays = (r: Range) => Math.round((Date.parse(`${r.to}T00:00:00Z`) - Date.parse(`${r.from}T00:00:00Z`)) / 86_400_000) + 1;

/** The same number of days just before this range (REP3 "versus the previous range"). */
export const previousRange = (r: Range): Range => ({ from: shiftDays(r.from, -rangeDays(r)), to: shiftDays(r.from, -1) });

export const PRESETS = [
  { label: "Last 4 weeks", range: () => ({ from: shiftDays(todayLocal(), -27), to: todayLocal() }) },
  { label: "Last 12 weeks", range: () => ({ from: shiftDays(todayLocal(), -83), to: todayLocal() }) },
  { label: "Next 4 weeks", range: () => ({ from: todayLocal(), to: shiftDays(todayLocal(), 27) }) },
];

export function RangeBar({
  range,
  onRangeChange,
  compare,
  onCompareChange,
  busy,
  children,
}: {
  range: Range;
  onRangeChange: (r: Range) => void;
  compare: boolean;
  onCompareChange: (v: boolean) => void;
  busy?: boolean;
  /** Extra controls at the end, e.g. the page's tabs on wide screens. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState(range);
  const preset = PRESETS.find((p) => {
    const r = p.range();
    return r.from === range.from && r.to === range.to;
  });
  const compareId = React.useId();
  return (
    <div
      data-slot="range-bar"
      className="bg-background/95 supports-[backdrop-filter]:bg-background/85 z-sticky sticky top-[calc(3.5rem+env(safe-area-inset-top)+var(--view-as-h,0px))] -mx-4 flex flex-wrap items-center gap-x-group gap-y-stack border-b scroll-line px-4 py-2 backdrop-blur md:top-[var(--view-as-h,0px)] md:-mx-8 md:px-8"
    >
      <ToggleGroup aria-label="Date range" className="max-w-full overflow-x-auto">
        {PRESETS.map((p) => (
          <ToggleGroupItem key={p.label} pressed={preset?.label === p.label} onClick={() => onRangeChange(p.range())} className="h-9 whitespace-nowrap">
            {p.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Button
        variant="outline"
        className={preset ? undefined : "selected"}
        aria-haspopup="dialog"
        onClick={() => (setDraft(range), setOpen(true))}
      >
        <CalendarRange aria-hidden />
        <span className="tabular-nums">{formatDateRange(range.from, range.to)}</span>
      </Button>
      <label htmlFor={compareId} className="flex items-center gap-stack text-sm">
        <Switch id={compareId} checked={compare} onCheckedChange={onCompareChange} />
        Compare with last year
      </label>
      {busy && (
        <span className="text-muted-foreground text-xs" role="status">
          Updating…
        </span>
      )}
      {children}
      <Dialog open={open} onOpenChange={setOpen} aria-labelledby="range-title" className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle id="range-title">Choose dates</DialogTitle>
          <DialogDescription>Every tab on Metrics uses these dates.</DialogDescription>
        </DialogHeader>
        <DialogBody className="grid gap-group sm:grid-cols-2">
          <Field label="From">
            <DateField shortcuts={false} value={draft.from} max={draft.to} onValueChange={(v) => v && setDraft({ ...draft, from: v })} />
          </Field>
          <Field label="To">
            <DateField shortcuts={false} value={draft.to} min={draft.from} onValueChange={(v) => v && setDraft({ ...draft, to: v })} />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button disabled={draft.from > draft.to} onClick={() => (onRangeChange(draft), setOpen(false))}>
            Show these dates
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}
