/**
 * The bar over every page while Roster support looks at a company (docs/adr/0071): whose company,
 * that nothing can be changed, when it ends, and the way out. Sets --view-as-h so the sidebar and
 * sticky headers sit under it.
 */
import { useEffect, useRef, useState } from "react";
import { Eye } from "lucide-react";
import type { SupportSessionInfo } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { leaveIfShut, post } from "@/lib/api";
import { clearPersistedCache } from "@/lib/query-persist";
import { until } from "./parts";

export function SupportBar({ support, company }: { support: SupportSessionInfo; company?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement.style;
    const ro = new ResizeObserver(() => root.setProperty("--view-as-h", `${el.offsetHeight}px`));
    ro.observe(el);
    // Time's up: say so now, not at the next click.
    const timer = window.setTimeout(() => leaveIfShut({ error: "support_ended" }), Math.min(Date.parse(support.endsAt) - Date.now(), 2 ** 31 - 1));
    return () => {
      ro.disconnect();
      root.removeProperty("--view-as-h");
      window.clearTimeout(timer);
    };
  }, [support.endsAt]);
  const leave = async () => {
    setLeaving(true);
    const res = await post<{ to: string }>("/auth/support/leave").catch(() => null);
    clearPersistedCache();
    window.location.assign(res?.to ?? "/");
  };
  return (
    <div ref={ref} role="region" aria-label="Support access" className="bg-foreground text-background sticky top-0 z-panel flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm">
      <Eye className="size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-medium">Looking at {company ?? "this company"} as Roster support.</span> Read only until {until(support.endsAt)}. They see every page you open; messages, email and files stay closed.
      </p>
      <Button size="sm" variant="outline" loading={leaving} onClick={leave}>
        Stop looking
      </Button>
    </div>
  );
}
