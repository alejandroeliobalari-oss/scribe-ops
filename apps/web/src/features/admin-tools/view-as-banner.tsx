/** View as (ADM5): a bar across the top while a senior manager looks at Roster as someone else, with the user type switcher. */
import { useEffect, useRef } from "react";
import { Eye } from "lucide-react";
import { ROLE_LABELS } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth";
import { stopViewAs } from "./api";
import { UserTypeSwitcher } from "./user-type-switcher";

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
    // Opaque backing so the page doesn't show through the tinted bar as it scrolls under it.
    <div ref={ref} role="status" className="bg-background sticky top-0 z-tabbar border-b text-sm">
      <div className="bg-warning/15 text-warning-foreground flex flex-wrap items-center justify-center gap-x-stack gap-y-inner px-4 py-2">
        <span className="flex min-w-0 items-center gap-inner">
          <Eye className="size-4 shrink-0" aria-hidden />
          <span>
            Viewing as <strong>{me.name}</strong>
            <span className="hidden sm:inline"> ({ROLE_LABELS[me.role]}). Read-only: changes are blocked.</span>
            <span className="sm:hidden">. Read-only.</span>
          </span>
        </span>
        <div className="flex w-full items-center justify-center gap-inner sm:w-auto">
          <UserTypeSwitcher role={me.role} userId={me.userId} className="min-w-0 flex-1 flex-nowrap sm:flex-none sm:flex-wrap" />
          <Button size="sm" variant="outline" className="shrink-0" onClick={stopViewAs}>
            Stop viewing
          </Button>
        </div>
      </div>
    </div>
  );
}
