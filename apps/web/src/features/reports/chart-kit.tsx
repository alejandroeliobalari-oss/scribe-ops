/**
 * Charts and number cards for Metrics, Reports and the business review (UI round 3, W8).
 * - COL6: data has its own small palette, not the button blue. A Division or Site keeps its color
 *   on every chart (picked from its id), and the palette has a lighter step for dark mode.
 * - DAT5: zeros are dimmed and "no data" is one mark (–) everywhere.
 * - DAT6: an info icon on every number that says how it's worked out.
 * - DAT7: bar lists sorted, scaled, top ten first with Show all, and an optional limit line.
 * - DAT8: every chart has a visible "View as table" switch; values show on hover and on tap.
 * - DAT9: export sits on each card's ⋯ menu, named after the card.
 * - DAT3: with fewer than three points a chart is a sentence instead.
 */
import * as React from "react";
import { Download, Info } from "lucide-react";
import type { ExportTable } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip } from "@/components/ui/tooltip";
import { useExportDialog } from "@/features/export/export-button";
import { cn } from "@/lib/utils";

// ---- Palette (COL6) -------------------------------------------------------------------

/**
 * Eight data colors, apart from the action blue, the teal accent and the status colors in hue or
 * lightness. Light mode steps sit near 55% lightness (3:1 against white for marks), dark mode steps
 * near 75% (3:1 against the dark card). `light-dark()` follows the page's color-scheme.
 */
const PALETTE: [light: string, dark: string][] = [
  ["oklch(52% 0.10 230)", "oklch(76% 0.09 230)"], // steel blue (single-series charts)
  ["oklch(58% 0.13 45)", "oklch(78% 0.11 50)"], // copper
  ["oklch(52% 0.11 300)", "oklch(76% 0.10 300)"], // violet
  ["oklch(55% 0.10 160)", "oklch(78% 0.10 160)"], // jade
  ["oklch(55% 0.14 10)", "oklch(76% 0.11 10)"], // rose
  ["oklch(56% 0.09 100)", "oklch(80% 0.10 100)"], // olive
  ["oklch(50% 0.08 265)", "oklch(76% 0.07 265)"], // slate indigo
  ["oklch(57% 0.11 75)", "oklch(80% 0.11 80)"], // ochre
];
const css = ([l, d]: [string, string]) => `light-dark(${l}, ${d})`;

/** The color of a one-series chart (fill rate, hours). */
export const CHART_MAIN = css(PALETTE[0]!);
/** A reference line (target, overtime limit). */
export const CHART_MARK = "light-dark(oklch(45% 0.02 260), oklch(80% 0.02 260))";

/** A stable color for a Division, Site or Client: the same id always gets the same color. */
export function seriesColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return css(PALETTE[h % PALETTE.length]!);
}

// ---- Numbers (DAT5, DAT6) ---------------------------------------------------------------

/** "How it's worked out" on a tile, column or card. Opens on hover, focus and tap-and-hold. */
export function InfoTip({ children, label = "How this is worked out", className }: { children: React.ReactNode; label?: string; className?: string }) {
  return (
    <Tooltip content={children}>
      <button
        type="button"
        aria-label={label}
        className={cn(
          "text-muted-foreground hover:text-foreground relative inline-flex size-5 shrink-0 items-center justify-center rounded-full align-middle after:absolute after:-inset-3 after:content-[''] pointer-coarse:after:-inset-3",
          className,
        )}
      >
        <Info className="size-3.5" aria-hidden />
      </button>
    </Tooltip>
  );
}

/** A number in a table: zeros dimmed, missing values one quiet mark. */
export function Num({ value, unit, className }: { value: number | string | null | undefined; unit?: string; className?: string }) {
  if (value === null || value === undefined || value === "" || value === "—" || value === "–")
    return (
      <span className={cn("text-muted-foreground", className)}>
        <span aria-hidden>–</span>
        <span className="sr-only">No data</span>
      </span>
    );
  const zero = value === 0 || value === "0" || value === "0%";
  return (
    <span className={cn("tabular-nums", zero && "text-muted-foreground", className)}>
      {value}
      {unit && <>&nbsp;{unit}</>}
    </span>
  );
}

// ---- Cards (DAT8, DAT9) --------------------------------------------------------------

/**
 * A metrics card: title with an info tip, an optional "View as table" switch for charts, and a
 * ⋯ menu with Export. `table` is what Export saves and what View as table shows.
 */
export function ChartCard({
  title,
  description,
  info,
  table,
  chart,
  flush,
  className,
  id,
  actions,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  info?: React.ReactNode;
  /** The card's numbers. Omit when there is nothing to export yet. */
  table?: (() => ExportTable) | null;
  /** True when the body is a chart: shows the View as table switch. */
  chart?: boolean;
  /** Body touches the card edges (tables). */
  flush?: boolean;
  className?: string;
  id?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [asTable, setAsTable] = React.useState(false);
  const switchId = React.useId();
  const ex = useExportDialog({ table: table ?? (() => ({ title, columns: [], rows: [] })) });
  return (
    <Card id={id} className={cn("min-w-0 scroll-mt-28", flush && "pb-0", className)}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-x-group gap-y-inner">
        <div className="min-w-0 flex-1 space-y-1">
          <CardTitle className="flex items-center gap-inner">
            {title}
            {info && <InfoTip>{info}</InfoTip>}
          </CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </div>
        <div className="flex shrink-0 items-center gap-stack">
          {actions}
          {chart && table && (
            <label htmlFor={switchId} data-print="hide" className="text-muted-foreground flex items-center gap-inner text-xs font-medium">
              <Switch id={switchId} checked={asTable} onCheckedChange={setAsTable} />
              View as table
            </label>
          )}
          {table && (
            <Menu label={`More for ${title}`}>
              <MenuItem icon={Download} onSelect={ex.open}>
                Export {title.toLowerCase()}…
              </MenuItem>
            </Menu>
          )}
        </div>
      </CardHeader>
      <CardContent className={cn(flush && "px-0")}>{asTable && table ? <PlainTable table={table()} flush={flush} /> : children}</CardContent>
      {table && ex.dialog}
    </Card>
  );
}

/** An ExportTable shown as a real table (View as table, and screen readers). */
export function PlainTable({ table, flush }: { table: ExportTable; flush?: boolean }) {
  if (!table.rows.length) return <p className={cn("text-sm", flush && "px-5 pb-5")}>No data in this range.</p>;
  return (
    <Table scrollLabel={`${table.title} table`}>
      <TableHeader>
        <TableRow>
          {table.columns.map((c, i) => (
            <TableHead key={i} className={cn(i === 0 ? (flush ? "pl-5" : "") : "text-right", i === table.columns.length - 1 && flush && "pr-5")}>
              {c}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {table.rows.map((row, i) => (
          <TableRow key={i}>
            {row.map((v, j) => (
              <TableCell key={j} className={cn(j === 0 ? (flush ? "pl-5" : "") : "text-right", j === row.length - 1 && flush && "pr-5")}>
                {j === 0 ? String(v ?? "") : <Num value={v as number | string | null} />}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

// ---- Bars (DAT7) ---------------------------------------------------------------------

export interface BarRow {
  id: string;
  name: string;
  value: number;
  /** Text after the value, e.g. "12 shifts". */
  detail?: string;
  /** Colors the bar by its series (COL6); defaults to the main chart color. */
  colorKey?: string;
}

/**
 * Horizontal bars, biggest first, top `limit` with Show all. A scale under the bars (0 and the
 * top value) and an optional dashed limit line, e.g. the overtime limit for the range.
 */
export function BarList({
  rows,
  unit,
  limit = 10,
  mark,
  label,
  empty,
  keepOrder,
}: {
  rows: BarRow[];
  unit: string;
  limit?: number;
  mark?: { value: number; label: string } | null;
  /** Names the list for screen readers, e.g. "Hours per scribe". */
  label: string;
  empty: string;
  /** Keep the given order (weekdays, months) instead of biggest first. */
  keepOrder?: boolean;
}) {
  const [all, setAll] = React.useState(false);
  if (!rows.length) return <p className="text-sm">{empty}</p>;
  const sorted = keepOrder ? rows : [...rows].sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const shown = all ? sorted : sorted.slice(0, limit);
  const top = Math.max(...sorted.map((r) => r.value), mark?.value ?? 0, 1);
  const pct = (v: number) => `${(v / top) * 100}%`;
  return (
    <div className="grid gap-stack">
      <ol aria-label={label} className="grid gap-stack">
        {shown.map((r) => {
          const over = mark && r.value > mark.value;
          return (
            <li key={r.id} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-stack text-sm">
              <span className="truncate" title={r.name}>
                {r.name}
              </span>
              <span className="bg-muted relative h-2.5 rounded-pill" aria-hidden>
                <span className="absolute inset-y-0 left-0 rounded-pill" style={{ width: pct(r.value), background: r.colorKey ? seriesColor(r.colorKey) : CHART_MAIN }} />
                {mark && <span className="absolute -inset-y-1 w-0 border-l-2 border-dashed" style={{ left: pct(mark.value), borderColor: CHART_MARK }} />}
              </span>
              <span className="w-20 text-right tabular-nums">
                {r.value.toLocaleString()}&nbsp;{unit}
                {over && <span className="sr-only">, over {mark.label.toLowerCase()}</span>}
                {r.detail && <span className="sr-only">, {r.detail}</span>}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="text-muted-foreground grid grid-cols-[minmax(0,9rem)_1fr_auto] gap-stack text-xs" aria-hidden>
        <span />
        <span className="relative h-4 tabular-nums">
          <span className="absolute left-0">0</span>
          {mark && (
            <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: pct(mark.value) }}>
              {mark.label}
            </span>
          )}
          {!mark && <span className="absolute right-0">{top.toLocaleString()}&nbsp;{unit}</span>}
        </span>
        <span className="w-20" />
      </div>
      {sorted.length > limit && (
        <Button variant="link" size="sm" className="h-auto justify-self-start px-0" onClick={() => setAll(!all)}>
          {all ? `Show the top ${limit}` : `Show all ${sorted.length}`}
        </Button>
      )}
    </div>
  );
}

// ---- Too little data (DAT3) ---------------------------------------------------------------

/** True when a series is too short to be worth a chart. */
export const tooFewPoints = (n: number) => n < 3;
