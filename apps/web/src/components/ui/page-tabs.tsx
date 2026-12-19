import * as React from "react";
import { ChevronDown } from "lucide-react";
import { Menu, MenuItem } from "@/components/ui/menu";
import { Tabs, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { withViewTransition } from "@/lib/view-transition";
import { cn } from "@/lib/utils";
import { chipCount } from "./pro";

/**
 * Page sections as underlined tabs (CMP5), remembered in the address (#section) so a link or a
 * reload opens the same tab. Rows wider than a phone scroll with an edge fade (CMP6). Switching
 * tabs cross-fades (MOT2).
 *
 *   const [tab, setTab] = usePageTab(["data", "jobs"] as const, "data");
 *   <PageTabs label="System health sections" value={tab} onValueChange={setTab}
 *     items={[{ value: "data", label: "Data health" }, { value: "jobs", label: "Jobs", count: 2 }]}>
 *     <TabsContent value="data">…</TabsContent>
 *   </PageTabs>
 */
export interface PageTabItem<T extends string = string> {
  value: T;
  label: React.ReactNode;
  /** A small count after the label, e.g. waiting items. Hidden when 0 or undefined. */
  count?: number;
  hidden?: boolean;
}

export function usePageTab<T extends string>(values: readonly T[], fallback: T): [T, (v: string) => void] {
  const read = React.useCallback((): T => {
    const h = decodeURIComponent(window.location.hash.slice(1)) as T;
    return values.includes(h) ? h : fallback;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values.join("|"), fallback]);
  const [tab, setTab] = React.useState<T>(read);
  React.useEffect(() => {
    const on = () => setTab(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, [read]);
  const pick = React.useCallback((v: string) => {
    setTab(v as T);
    history.replaceState(history.state, "", `#${encodeURIComponent(v)}`);
  }, []);
  return [tab, pick];
}

export function PageTabs<T extends string>({
  label,
  value,
  onValueChange,
  items,
  className,
  children,
}: {
  /** Names the tab row for screen readers, e.g. "Attendance sections". */
  label: string;
  value: T;
  onValueChange: (v: string) => void;
  items: PageTabItem<T>[];
  className?: string;
  children: React.ReactNode;
}) {
  // Critique R5 (Hick's law): past 6 sections, the first 5 stay in the row and the rest go under
  // "More". The section you're on always shows in the row. Put the most used sections first.
  const shown = items.filter((i) => !i.hidden);
  let row = shown;
  let extra: PageTabItem<T>[] = [];
  if (shown.length > MAX_TABS) {
    row = shown.slice(0, KEEP_TABS);
    extra = shown.slice(KEEP_TABS);
    const here = extra.find((i) => i.value === value);
    if (here) {
      row = [...row, here];
      extra = extra.filter((i) => i !== here);
    }
  }
  const pick = (v: string) => withViewTransition(() => onValueChange(v));
  const extraCount = extra.reduce((n, i) => n + (i.count ?? 0), 0);
  return (
    <Tabs value={value} onValueChange={pick} className={className}>
      <div className="relative">
        <TabsList aria-label={label} className={extra.length ? "pr-28" : undefined}>
          {row.map((i) => (
            <TabsTrigger key={i.value} value={i.value}>
              {i.label}
              {!!i.count && <TabsCount>{i.count}</TabsCount>}
            </TabsTrigger>
          ))}
        </TabsList>
        {extra.length > 0 && (
          <div className="bg-background absolute top-0 right-0 bottom-px flex items-center pl-1">
            <Menu
              label={`More ${label.toLowerCase()}`}
              triggerClassName="h-9 border-0 text-muted-foreground hover:text-foreground"
              trigger={
                <>
                  More<span className="sr-only"> sections</span>
                  {extraCount > 0 && <TabsCount>{extraCount}</TabsCount>}
                  <ChevronDown className="size-4" aria-hidden />
                </>
              }
            >
              {extra.map((i) => (
                <MenuItem key={i.value} onSelect={() => pick(i.value)}>
                  {i.label}
                  {!!i.count && <span className={cn(chipCount, "ml-auto pl-3")}>{i.count}</span>}
                </MenuItem>
              ))}
            </Menu>
          </div>
        )}
      </div>
      {children}
    </Tabs>
  );
}

const MAX_TABS = 6;
const KEEP_TABS = 5;
