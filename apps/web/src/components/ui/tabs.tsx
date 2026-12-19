import * as React from "react";
import { cn } from "@/lib/utils";
import { chip, chipCount, segment, segmentedTrack, typeLabel } from "./pro";

/**
 * shadcn-style Tabs without Radix. Controlled: pass value and onValueChange.
 * Keyboard: arrow keys move between tabs, Home/End jump to the ends (WAI-ARIA tabs pattern).
 */
const TabsContext = React.createContext<{
  value: string;
  onValueChange: (v: string) => void;
  id: string;
  /** Values whose <TabsContent> is on screen: a tab only points at a panel that exists (aria-controls must reference a real id). */
  panels: ReadonlySet<string>;
  setPanel: (value: string, shown: boolean) => void;
} | null>(null);

function useTabs() {
  const ctx = React.useContext(TabsContext);
  if (!ctx) throw new Error("Tabs parts must be inside <Tabs>");
  return ctx;
}

function Tabs({
  value,
  onValueChange,
  className,
  ...props
}: React.ComponentProps<"div"> & { value: string; onValueChange: (v: string) => void }) {
  const id = React.useId();
  const [panels, setPanels] = React.useState<ReadonlySet<string>>(new Set());
  const setPanel = React.useCallback((v: string, shown: boolean) => {
    setPanels((prev) => {
      if (prev.has(v) === shown) return prev;
      const next = new Set(prev);
      if (shown) next.add(v);
      else next.delete(v);
      return next;
    });
  }, []);
  return (
    <TabsContext.Provider value={{ value, onValueChange, id, panels, setPanel }}>
      <div data-slot="tabs" className={cn("flex flex-col gap-3", className)} {...props} />
    </TabsContext.Provider>
  );
}

type TabsVariant = "underline" | "segmented" | "pills";
const VariantContext = React.createContext<TabsVariant>("underline");

/**
 * CMP5: three looks, one job each. "underline" (default) for page sections, "segmented" for view
 * switches, "pills" for filters. CMP6: when the row is wider than the screen it scrolls, fades at the
 * edge that has more, and keeps the active tab in view.
 */
function TabsList({
  className,
  onKeyDown,
  variant = "underline",
  children,
  ...props
}: React.ComponentProps<"div"> & { variant?: TabsVariant }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [edges, setEdges] = React.useState({ start: false, end: false });
  const tabs = React.useContext(TabsContext);
  const measure = React.useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const start = el.scrollLeft > 2;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setEdges((p) => (p.start === start && p.end === end ? p : { start, end }));
  }, []);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  // Keep the active tab on screen when it changes (and on first paint).
  React.useEffect(() => {
    const el = ref.current;
    const active = el?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!el || !active) return;
    const left = active.offsetLeft - el.offsetLeft;
    if (left < el.scrollLeft || left + active.offsetWidth > el.scrollLeft + el.clientWidth) {
      el.scrollTo({ left: Math.max(0, left - 24), behavior: "instant" as ScrollBehavior });
    }
    measure();
  }, [tabs?.value, measure]);
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(e);
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)')];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const next =
      e.key === "ArrowRight" ? all[(i + 1) % all.length]
      : e.key === "ArrowLeft" ? all[(i - 1 + all.length) % all.length]
      : e.key === "Home" ? all[0]
      : e.key === "End" ? all[all.length - 1]
      : undefined;
    if (!next) return;
    e.preventDefault();
    next.focus();
    next.click();
  };
  const fade =
    edges.start && edges.end ? "[mask-image:linear-gradient(to_right,transparent,black_2rem,black_calc(100%-2rem),transparent)]"
    : edges.end ? "[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]"
    : edges.start ? "[mask-image:linear-gradient(to_right,transparent,black_2rem)]"
    : "";
  return (
    <VariantContext.Provider value={variant}>
      <div
        ref={ref}
        role="tablist"
        data-slot="tabs-list"
        data-variant={variant}
        onKeyDown={move}
        onScroll={measure}
        className={cn(
          "flex max-w-full items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
          variant === "underline" && "w-full gap-1 border-b",
          variant === "segmented" && cn(segmentedTrack, "h-9 pointer-coarse:h-11"),
          variant === "pills" && "w-fit gap-1.5",
          fade,
          className,
        )}
        {...props}
      >
        {children}
      </div>
    </VariantContext.Provider>
  );
}

function TabsTrigger({ value, className, ...props }: React.ComponentProps<"button"> & { value: string }) {
  const tabs = useTabs();
  const variant = React.useContext(VariantContext);
  const active = tabs.value === value;
  return (
    <button
      type="button"
      role="tab"
      id={`${tabs.id}-tab-${value}`}
      aria-controls={tabs.panels.has(value) ? `${tabs.id}-panel-${value}` : undefined}
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      data-state={active ? "active" : "inactive"}
      onClick={() => tabs.onValueChange(value)}
      className={cn(
        cn(typeLabel, "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50 [&_svg]:size-4"),
        variant === "underline" &&
          "text-muted-foreground hover:text-foreground -mb-px h-10 border-b-2 border-transparent px-3 pointer-coarse:h-11 data-[state=active]:border-brand data-[state=active]:text-foreground",
        variant === "segmented" &&
          // React Bits Pro App UI segmented control (docs/adr/0054); it marks the choice with aria-checked, tabs with data-state.
          cn(segment, "h-full flex-1 data-[state=active]:bg-white data-[state=active]:text-neutral-900 data-[state=active]:shadow-[0_1px_2px_rgb(0_0_0/0.1)] dark:data-[state=active]:bg-neutral-800 dark:data-[state=active]:text-neutral-100"),
        variant === "pills" &&
          cn(chip, "h-8 rounded-pill px-3 pointer-coarse:h-11 data-[state=active]:selected-pill data-[state=active]:border-transparent data-[state=active]:shadow-none"),
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ value, className, ...props }: React.ComponentProps<"div"> & { value: string }) {
  const tabs = useTabs();
  const shown = tabs.value === value;
  const { setPanel } = tabs;
  React.useEffect(() => {
    setPanel(value, shown);
    return () => setPanel(value, false);
  }, [setPanel, value, shown]);
  if (!shown) return null;
  return (
    <div
      role="tabpanel"
      id={`${tabs.id}-panel-${value}`}
      aria-labelledby={`${tabs.id}-tab-${value}`}
      data-slot="tabs-content"
      className={cn("outline-none", className)}
      {...props}
    />
  );
}

/** A small count after a tab label, e.g. "Pending 3". */
function TabsCount({ children }: { children: React.ReactNode }) {
  return <span className={cn(chipCount, "bg-neutral-900/5 dark:bg-neutral-100/5 rounded-[var(--rb-r-xs,4px)] px-1")}>{children}</span>;
}

export { Tabs, TabsList, TabsTrigger, TabsContent, TabsCount };
