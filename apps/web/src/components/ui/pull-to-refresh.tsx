import * as React from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * PHO "pull to refresh": on touch screens, pulling down at the top of a list page runs `onRefresh`
 * (refetch your queries). Live updates already keep pages fresh; this is the gesture people try.
 */
const TRIGGER = 72;

export function PullToRefresh({ onRefresh, children, className }: { onRefresh: () => Promise<unknown> | void; children: React.ReactNode; className?: string }) {
  const [pull, setPull] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const start = React.useRef<number | null>(null);
  return (
    <div
      className={cn("relative", className)}
      onTouchStart={(e) => {
        if (window.scrollY > 0 || busy) return;
        start.current = e.touches[0]!.clientY;
      }}
      onTouchMove={(e) => {
        if (start.current == null) return;
        const d = e.touches[0]!.clientY - start.current;
        if (d <= 0 || window.scrollY > 0) return setPull(0);
        setPull(Math.min(TRIGGER * 1.5, d * 0.5));
      }}
      onTouchEnd={async () => {
        start.current = null;
        if (pull >= TRIGGER && !busy) {
          setBusy(true);
          setPull(TRIGGER * 0.6);
          try {
            await onRefresh();
          } finally {
            setBusy(false);
            setPull(0);
          }
        } else setPull(0);
      }}
    >
      <div
        aria-hidden={!busy}
        role={busy ? "status" : undefined}
        className="text-muted-foreground pointer-events-none flex items-end justify-center overflow-hidden text-xs transition-[height] duration-fast"
        style={{ height: pull }}
      >
        <span className="mb-2 inline-flex items-center gap-1.5">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" style={{ rotate: `${(pull / TRIGGER) * 180}deg` }} />}
          {busy ? "Refreshing…" : pull >= TRIGGER ? "Release to refresh" : "Pull to refresh"}
        </span>
      </div>
      {children}
    </div>
  );
}
