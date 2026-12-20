import * as React from "react";
import { ArrowDown, ArrowUp, ChevronRight, ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, QueryError } from "@/components/empty-state";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { LONG_LIST, useWindowedRows } from "@/lib/long-list";

/** True inside a phone card's stretched button: content there must not add its own buttons. */
export const InsideRowButton = React.createContext(false);

/**
 * CMP11: one data table for every list of things (scribes, providers, people, metrics).
 * - Sticky header, sort by any column that has `sortValue` (DIR "sort by any column").
 * - Columns drop by the table's own width, lowest `priority` last, so it holds up when a side
 *   panel opens (TOK13). On a phone-sized screen (under 768px) with the table under `cardBelow` px
 *   it becomes a list of cards (PHO "cards instead of
 *   tables on phones"): the first column is the title, the rest are label and value lines.
 * - Rows open with click, Enter or Space (`onRowClick`), and selection mode adds checkboxes.
 * - TAB4: give `rowHref` and the first column's content becomes a real link (new tab, long-press).
 * - Loading, error and empty rows in one place. ACC4: scrolls sideways reachable by keyboard.
 * - F3: give `cardRow` and phone cards become one-line list rows (avatar and name, one summary line,
 *   a chevron) that open the row; editing happens in what opens. Checkboxes wait behind "Select".
 * - PRF4: past 200 rows only the rows near the screen are drawn (lib/long-list.ts).
 */
export interface DataColumn<T> {
  id: string;
  header: React.ReactNode;
  cell: (row: T) => React.ReactNode;
  /** Makes the column sortable. */
  sortValue?: (row: T) => string | number | null | undefined;
  /** 1 (default) always shows; 2 from 640px of table width, 3 from 900px, 4 from 1200px. */
  priority?: 1 | 2 | 3 | 4;
  align?: "start" | "end";
  className?: string;
  /** Label in the phone card; false leaves the column out of the card. Defaults to the header text. */
  cardLabel?: string | false;
}

const BREAK = { 1: 0, 2: 640, 3: 900, 4: 1200 } as const;

export function DataTable<T>({
  rows,
  columns,
  getRowId,
  label,
  onRowClick,
  rowLabel,
  rowHref,
  isRowSelected,
  selection,
  loading,
  error,
  empty,
  defaultSort,
  cardBelow = 600,
  cardRow,
  stickyHeader = true,
  pinFirstColumn,
  className,
}: {
  rows: T[];
  columns: DataColumn<T>[];
  getRowId: (row: T) => string;
  /** Names the table, e.g. "Scribes". */
  label: string;
  onRowClick?: (row: T) => void;
  /** Accessible name of a clickable row, e.g. `Edit ${s.name}`. */
  rowLabel?: (row: T) => string;
  rowHref?: (row: T) => string | undefined;
  /** Highlights the open row with the shared selected style (COL5). */
  isRowSelected?: (row: T) => boolean;
  /** Checkbox selection. */
  selection?: {
    selected: ReadonlySet<string>;
    onChange: (next: Set<string>) => void;
    label: (row: T) => string;
    /**
     * PPL4: checkboxes without a "Select" mode. The checkbox column is always there (shown on hover
     * with a mouse, always on touch and once anything is ticked) and a row click still opens the row.
     */
    always?: boolean;
  };
  loading?: boolean;
  error?: { message?: string; onRetry?: () => void } | null;
  empty?: React.ReactNode;
  defaultSort?: { id: string; dir: "asc" | "desc" };
  cardBelow?: number;
  /** F3: compact phone rows. `title` replaces the first column's content, `line` is the one summary line under it. */
  cardRow?: { avatar?: (row: T) => React.ReactNode; title?: (row: T) => React.ReactNode; line: (row: T) => React.ReactNode };
  stickyHeader?: boolean;
  pinFirstColumn?: boolean;
  className?: string;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState<number | null>(null);
  React.useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [sort, setSort] = React.useState(defaultSort ?? null);
  const [narrowScreen, setNarrowScreen] = React.useState(() => window.matchMedia("(max-width: 767px)").matches);
  React.useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const on = () => setNarrowScreen(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  const sorted = React.useMemo(() => {
    const col = sort && columns.find((c) => c.id === sort.id);
    if (!col?.sortValue) return rows;
    const val = col.sortValue;
    const dir = sort!.dir === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = val(a);
      const y = val(b);
      if (x == null || x === "") return 1;
      if (y == null || y === "") return -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: "base" })) * dir;
    });
  }, [rows, columns, sort]);

  const bodyRef = React.useRef<HTMLTableSectionElement>(null);
  const win = useWindowedRows(bodyRef, sorted.length);
  const w = width ?? 1024;
  // Cards on phone-sized screens only; on a laptop a narrow table drops columns instead.
  const cards = width != null && w < cardBelow && narrowScreen;
  const visible = columns.filter((c) => w >= BREAK[c.priority ?? 1]);
  // F3: compact phone rows keep their checkboxes behind a "Select" button until something is ticked.
  const [selecting, setSelecting] = React.useState(false);
  const compact = cards && !!cardRow;
  const sel = compact && selection && !selecting && selection.selected.size === 0 ? undefined : selection;
  const allOn = sel && sorted.length > 0 && sorted.every((r) => sel.selected.has(getRowId(r)));
  const toggle = (id: string) => {
    if (!sel) return;
    const next = new Set(sel.selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    sel.onChange(next);
  };
  const toggleMode = !!sel && !sel.always;
  const open = (r: T) => (toggleMode ? toggle(getRowId(r)) : onRowClick?.(r));
  const clickable = !!(toggleMode || onRowClick);
  const anyTicked = !!sel && sel.selected.size > 0;
  // With `always`, the checkbox hides until the row is hovered or focused, unless something is ticked.
  const hoverBox = sel?.always && !anyTicked ? "mouse-only:opacity-0 mouse-only:group-hover/row:opacity-100 mouse-only:group-focus-within/row:opacity-100 mouse-only:focus-within:opacity-100" : "";

  /**
   * The first column's content. In the table it is a link when `rowHref` is given (TAB4). In the
   * phone cards it is the card's one control, stretched over the whole card, so the card has a
   * real name and no nested buttons.
   */
  const first = (r: T, stretch = false, content: React.ReactNode = columns[0]!.cell(r)) => {
    const href = rowHref?.(r);
    const cover = stretch ? "after:absolute after:inset-0 after:content-['']" : "";
    if (href)
      return (
        <a
          href={href}
          onClick={(e) => {
            // Plain click keeps the in-page behaviour (open the editor); modifiers open a new tab.
            if ((onRowClick || toggleMode) && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
              e.preventDefault();
              if (stretch) open(r);
            }
          }}
          className={cn("inline-flex min-h-6 items-center hover:underline", cover)}
        >
          {content}
        </a>
      );
    if (stretch && clickable)
      return (
        <button type="button" onClick={() => open(r)} className={cn("min-h-6 text-left", cover)}>
          <InsideRowButton.Provider value>{content}</InsideRowButton.Provider>
        </button>
      );
    return content;
  };

  const rowKeys = (r: T) =>
    clickable
      ? {
          tabIndex: 0,
          "aria-label": toggleMode ? sel!.label(r) : rowLabel?.(r),
          onClick: (e: React.MouseEvent) => {
            // Clicks on a control inside the row (a menu, a link with a modifier) are theirs.
            const t = e.target as HTMLElement;
            if (t.closest("button, input, label, [role=menuitem]")) return;
            if (t.closest("a") && e.defaultPrevented === false) return;
            open(r);
          },
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              open(r);
            }
          },
        }
      : {};

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="grid gap-2 p-4" aria-busy="true" aria-label={`Loading ${label}`}>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-8" />
        ))}
      </div>
    );
  } else if (error) {
    body = <QueryError message={error.message} onRetry={error.onRetry} />;
  } else if (sorted.length === 0) {
    body = empty ?? <EmptyState title="No rows to show yet" />;
  } else if (compact) {
    body = (
      <>
        {selection && (
          <div className="flex items-center justify-between gap-stack border-b px-4 py-1.5 text-sm">
            <span className="text-muted-foreground">
              {selection.selected.size ? `${selection.selected.size} selected` : `${sorted.length} ${label.toLowerCase()}`}
            </span>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={!!sel}
              onClick={() => {
                if (sel) selection.onChange(new Set());
                setSelecting(!sel);
              }}
            >
              {sel ? "Done" : "Select"}
            </Button>
          </div>
        )}
        <ul aria-label={label} className="divide-y">
          {sorted.map((r) => {
            const id = getRowId(r);
            const on = isRowSelected?.(r) || (!!sel && sel.selected.has(id));
            return (
              <li
                key={id}
                data-selected={on || undefined}
                className={cn("selectable relative flex min-h-14 items-center gap-3 px-4 py-2", clickable && "active:bg-accent", on && "selected", sorted.length > LONG_LIST && "offscreen-skip [--row-estimate:3.5rem]")}
              >
                {sel && <Checkbox aria-label={sel.label(r)} className="relative z-[1]" checked={sel.selected.has(id)} onChange={() => toggle(id)} />}
                {cardRow!.avatar?.(r)}
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <div className="min-w-0 font-medium">{first(r, true, cardRow!.title ? cardRow!.title(r) : undefined)}</div>
                  <div className="text-muted-foreground truncate text-sm">{cardRow!.line(r)}</div>
                </div>
                {clickable && <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden />}
              </li>
            );
          })}
        </ul>
      </>
    );
  } else if (cards) {
    body = (
      <ul aria-label={label} className="divide-y">
        {sorted.map((r) => {
          const id = getRowId(r);
          const on = toggleMode ? sel!.selected.has(id) : isRowSelected?.(r) || (!!sel && sel.selected.has(id));
          return (
            <li
              key={id}
              data-selected={on || undefined}
              className={cn("selectable relative flex items-start gap-3 px-4 py-3", clickable && "active:bg-accent", on && "selected", sorted.length > LONG_LIST && "offscreen-skip [--row-estimate:5rem]")}
            >
              {sel && <Checkbox aria-label={sel.label(r)} className="relative z-[1] mt-0.5" checked={sel.selected.has(id)} onChange={() => toggle(id)} />}
              <div className="grid min-w-0 flex-1 gap-1">
                <div className="min-w-0 font-medium">{first(r, true)}</div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
                  {columns.slice(1).map((c) => {
                    if (c.cardLabel === false) return null;
                    const v = c.cell(r);
                    if (v == null || v === "") return null;
                    return (
                      <React.Fragment key={c.id}>
                        <dt className="text-muted-foreground">{c.cardLabel ?? (typeof c.header === "string" ? c.header : c.id)}</dt>
                        <dd className="relative z-[1] min-w-0 break-words [&:not(:has(a,button,input))]:static">{v}</dd>
                      </React.Fragment>
                    );
                  })}
                </dl>
              </div>
            </li>
          );
        })}
      </ul>
    );
  } else {
    body = (
      <Table aria-label={label} scrollLabel={label} stickyHeader={stickyHeader} pinFirstColumn={pinFirstColumn}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {sel && (
              <TableHead className={cn("w-10", hoverBox && "mouse-only:[&:not(:hover):not(:focus-within)]:opacity-0")}>
                <Checkbox
                  aria-label="Select all shown"
                  checked={!!allOn}
                  onChange={(e) => sel.onChange(e.target.checked ? new Set(sorted.map(getRowId)) : new Set())}
                />
              </TableHead>
            )}
            {visible.map((c) => {
              const dir = sort?.id === c.id ? sort.dir : null;
              return (
                <TableHead
                  key={c.id}
                  aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : c.sortValue ? "none" : undefined}
                  className={cn(c.align === "end" && "text-right", c.className)}
                >
                  {c.sortValue ? (
                    <button
                      type="button"
                      onClick={() => setSort(dir === "asc" ? { id: c.id, dir: "desc" } : dir === "desc" && defaultSort?.id !== c.id ? null : { id: c.id, dir: "asc" })}
                      className={cn("hover:text-foreground -mx-1 inline-flex items-center gap-1 rounded px-1 py-1", dir && "text-foreground")}
                    >
                      {c.header}
                      {dir === "asc" ? <ArrowUp className="size-3.5" aria-hidden /> : dir === "desc" ? <ArrowDown className="size-3.5" aria-hidden /> : <ChevronsUpDown className="size-3.5 opacity-50" aria-hidden />}
                    </button>
                  ) : (
                    c.header
                  )}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody ref={bodyRef}>
          {win.padTop > 0 && (
            <tr aria-hidden data-spacer style={{ height: win.padTop }}>
              <td colSpan={visible.length + (sel ? 1 : 0)} />
            </tr>
          )}
          {(win.on ? sorted.slice(win.start, win.end) : sorted).map((r) => {
            const id = getRowId(r);
            const on = toggleMode ? sel!.selected.has(id) : isRowSelected?.(r) || (!!sel && sel.selected.has(id));
            return (
              <TableRow
                key={id}
                aria-selected={clickable ? !!on : undefined}
                data-state={on ? "selected" : undefined}
                className={cn("group/row", clickable && "cursor-pointer")}
                {...rowKeys(r)}
              >
                {sel && (
                  <TableCell className={cn("w-10", hoverBox)}>
                    <Checkbox
                      aria-label={sel.label(r)}
                      tabIndex={toggleMode ? -1 : 0}
                      checked={sel.selected.has(id)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggle(id)}
                    />
                  </TableCell>
                )}
                {visible.map((c, i) => (
                  <TableCell key={c.id} className={cn("whitespace-normal", c.align === "end" && "text-right", c.className)}>
                    {i === 0 ? first(r) : c.cell(r)}
                  </TableCell>
                ))}
              </TableRow>
            );
          })}
          {win.padBottom > 0 && (
            <tr aria-hidden data-spacer style={{ height: win.padBottom }}>
              <td colSpan={visible.length + (sel ? 1 : 0)} />
            </tr>
          )}
        </TableBody>
      </Table>
    );
  }

  return (
    <div ref={box} data-slot="data-table" className={cn("min-w-0", className)}>
      {body}
    </div>
  );
}
