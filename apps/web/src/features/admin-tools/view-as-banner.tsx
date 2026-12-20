/** View as (ADM5): a bar across the top while a senior manager looks at Roster as someone else. */
import { useEffect, useRef } from "react";
import { Eye } from "lucide-react";
import { ROLE_LABELS } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { stopViewAs } from "./api";

export function ViewAsBanner() {
  const me = useMe();
  const ref = useRef<HTMLDivElement>(null);
  // The sticky sidebar subtracts this height, so its footer stays on screen.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const obs = new ResizeObserver(() => root.style.setProperty("--view-as-h", `${el.offsetHeight}px`));
    obs.observe(el);
    return () => {
      obs.disconnect();
      root.style.removeProperty("--view-as-h");
    };
  }, [me.viewAsBy]);
  if (!me.viewAsBy) return null;
  return (
    <div ref={ref} role="status" className="bg-warning/15 text-warning-foreground sticky top-0 z-tabbar flex flex-wrap items-center justify-center gap-x-stack gap-y-inner border-b px-4 py-2 text-sm">
      <Eye className="size-4" aria-hidden />
      <span>
        Viewing as <strong>{me.name}</strong> ({me.roleName ?? ROLE_LABELS[me.role]}). Read-only: changes are blocked.
      </span>
      <Button size="sm" variant="outline" onClick={stopViewAs}>
        Stop viewing
      </Button>
    </div>
  );
}
