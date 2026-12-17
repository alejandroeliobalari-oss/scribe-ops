import * as React from "react";
import { cn } from "@/lib/utils";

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

function TabsList({ className, onKeyDown, ...props }: React.ComponentProps<"div">) {
  const move = (e: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(e);
    const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)')];
    const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const next =
      e.key === "ArrowRight" ? tabs[(i + 1) % tabs.length]
      : e.key === "ArrowLeft" ? tabs[(i - 1 + tabs.length) % tabs.length]
      : e.key === "Home" ? tabs[0]
      : e.key === "End" ? tabs[tabs.length - 1]
      : undefined;
    if (!next) return;
    e.preventDefault();
    next.focus();
    next.click();
  };
  return (
    <div
      role="tablist"
      data-slot="tabs-list"
      onKeyDown={move}
      className={cn("bg-muted text-muted-foreground inline-flex h-9 w-fit max-w-full items-center justify-start overflow-x-auto rounded-lg p-[3px]", className)}
      {...props}
    />
  );
}

function TabsTrigger({ value, className, ...props }: React.ComponentProps<"button"> & { value: string }) {
  const tabs = useTabs();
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
        "text-foreground/70 hover:text-foreground inline-flex h-full flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-3 py-1 text-sm font-medium whitespace-nowrap transition-[color,box-shadow] outline-none disabled:opacity-50 [&_svg]:size-4",
        "focus-visible:ring-ring/50 focus-visible:ring-[3px]",
        active && "bg-background text-foreground shadow-sm dark:bg-input/40",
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
  return <span className="text-muted-foreground bg-foreground/5 rounded px-1 text-xs tabular-nums">{children}</span>;
}

export { Tabs, TabsList, TabsTrigger, TabsContent, TabsCount };
