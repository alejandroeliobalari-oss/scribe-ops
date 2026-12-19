import * as React from "react";
import { cn } from "@/lib/utils";
import { table, tableCell, tableHead, tableRow, text3, typeBodySm } from "./pro";

/**
 * Plain table parts (shadcn look). For lists with sorting, phone cards and selection use DataTable.
 *
 * ACC4: when the table is wider than its box, the scroll area becomes keyboard-reachable and named
 * (from `scrollLabel`, else the table's caption or aria-label), so it passes axe's
 * scrollable-region-focusable check everywhere without each page remembering.
 * TAB6: `pinFirstColumn` keeps the first column in place while the rest scrolls; scroll shadows show
 * there is more to either side.
 * `stickyHeader` keeps the header row visible while the page scrolls.
 */
function Table({
  className,
  scrollLabel,
  pinFirstColumn,
  stickyHeader,
  ...props
}: React.ComponentProps<"table"> & { scrollLabel?: string; pinFirstColumn?: boolean; stickyHeader?: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = React.useState({ overflow: false, start: false, end: false });
  const measure = React.useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const overflow = el.scrollWidth > el.clientWidth + 1;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setScroll((p) => (p.overflow === overflow && p.start === start && p.end === end ? p : { overflow, start, end }));
  }, []);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const table = el.querySelector("table");
    if (table) ro.observe(table);
    return () => ro.disconnect();
  }, [measure]);
  const name = scrollLabel ?? props["aria-label"] ?? undefined;
  const focusable = scrollLabel != null || scroll.overflow;
  return (
    <div
      ref={ref}
      data-slot="table-container"
      data-scroll-start={scroll.start || undefined}
      data-scroll-end={scroll.end || undefined}
      onScroll={measure}
      className={cn(
        "relative w-full outline-none",
        stickyHeader ? "overflow-x-clip" : "overflow-x-auto",
        // Scroll shadows (TAB6): an inset shade on the side that has more.
        "data-[scroll-end]:shadow-[inset_-12px_0_10px_-10px_rgb(0_0_0/0.18)] data-[scroll-start]:shadow-[inset_12px_0_10px_-10px_rgb(0_0_0/0.18)]",
        "data-[scroll-start]:data-[scroll-end]:shadow-[inset_12px_0_10px_-10px_rgb(0_0_0/0.18),inset_-12px_0_10px_-10px_rgb(0_0_0/0.18)]",
      )}
      {...(focusable ? { tabIndex: 0, role: "region", "aria-label": name ?? "Table, scrolls sideways" } : {})}
    >
      <table
        data-slot="table"
        data-pin-first={pinFirstColumn || undefined}
        data-sticky-header={stickyHeader || undefined}
        className={cn(
          // React Bits Pro App UI table (docs/adr/0054): ruled cells, quiet header.
          table,
          // Rules on rows, not cells, so a cell faded out on hover keeps its line.
          "border-collapse caption-bottom tabular-nums",
          pinFirstColumn &&
            "[&_tr>*:first-child]:bg-card [&_tr>*:first-child]:sticky [&_tr>*:first-child]:left-0 [&_tr>*:first-child]:z-[1] [&_tr>*:first-child]:shadow-[1px_0_0_var(--border)]",
          stickyHeader && "[&_thead_th]:bg-card [&_thead_th]:sticky [&_thead_th]:top-0 [&_thead_th]:z-[2]",
          className,
        )}
        {...props}
      />
    </div>
  );
}
function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return <thead data-slot="table-header" className={cn(className)} {...props} />;
}
function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" className={cn(className)} {...props} />;
}
function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(tableRow, "border-b border-neutral-900/8 dark:border-neutral-100/8 [tbody_&:last-child]:border-b-0 selectable data-[state=selected]:selected", className)}
      {...props}
    />
  );
}
function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(tableHead, "border-b-0 h-9 text-left font-[450]", className)}
      {...props}
    />
  );
}
function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return <td data-slot="table-cell" className={cn(tableCell, "border-b-0 py-2", className)} {...props} />;
}
function TableCaption({ className, ...props }: React.ComponentProps<"caption">) {
  return <caption data-slot="table-caption" className={cn(typeBodySm, text3, "mt-3", className)} {...props} />;
}

export { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableCaption };
