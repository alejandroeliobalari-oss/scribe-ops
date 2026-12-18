import * as React from "react";
import { Tabs, TabsCount, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { withViewTransition } from "@/lib/view-transition";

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
  return (
    <Tabs value={value} onValueChange={(v) => withViewTransition(() => onValueChange(v))} className={className}>
      <TabsList aria-label={label}>
        {items
          .filter((i) => !i.hidden)
          .map((i) => (
            <TabsTrigger key={i.value} value={i.value}>
              {i.label}
              {!!i.count && <TabsCount>{i.count}</TabsCount>}
            </TabsTrigger>
          ))}
      </TabsList>
      {children}
    </Tabs>
  );
}
