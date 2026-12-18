/**
 * Swipe right to approve, left to decline (MOB2, docs/adr/0033). Touch, pen and mouse all work;
 * a mostly-vertical drag is left to the page so lists still scroll. The row's own buttons do
 * the same thing, so nothing depends on swiping (keyboard and screen reader users never need it).
 */
import { useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";

/** How far (px) to drag before letting go counts. */
const THRESHOLD = 96;

export function SwipeRow({
  children,
  onApprove,
  onDecline,
  approveLabel,
  declineLabel,
  disabled,
  className,
}: {
  children: React.ReactNode;
  onApprove: () => void;
  onDecline: () => void;
  approveLabel: string;
  declineLabel: string;
  disabled?: boolean;
  className?: string;
}) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number; id: number; swiping: boolean } | null>(null);

  const reset = () => {
    start.current = null;
    setDx(0);
  };

  return (
    <div className={cn("relative overflow-hidden", className)}>
      {/* What letting go would do, revealed under the row as it slides. */}
      <div
        aria-hidden
        className={cn(
          "absolute inset-0 flex items-center px-5 text-sm font-medium",
          dx > 0 ? "bg-success/15 text-success justify-start" : "bg-destructive/10 text-destructive justify-end",
          dx === 0 && "invisible",
        )}
      >
        {dx > 0 ? (
          <span className={cn("flex items-center gap-inner transition-transform", dx >= THRESHOLD && "scale-110")}>
            <Check className="size-4" /> {approveLabel}
          </span>
        ) : (
          <span className={cn("flex items-center gap-inner transition-transform", -dx >= THRESHOLD && "scale-110")}>
            {declineLabel} <X className="size-4" />
          </span>
        )}
      </div>
      <div
        data-swipe-row
        className={cn("bg-card relative touch-pan-y select-none", dx === 0 && "transition-transform duration-base")}
        style={{ transform: dx ? `translateX(${dx}px)` : undefined }}
        onPointerDown={(e) => {
          if (disabled || (e.pointerType === "mouse" && e.button !== 0)) return;
          // Leave buttons, links and checkboxes alone.
          if ((e.target as HTMLElement).closest("button, a, input, select, textarea, label")) return;
          start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, swiping: false };
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s || s.id !== e.pointerId) return;
          const mx = e.clientX - s.x;
          const my = e.clientY - s.y;
          if (!s.swiping) {
            if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) return reset(); // scrolling the list
            if (Math.abs(mx) < 10) return;
            s.swiping = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          setDx(Math.max(-160, Math.min(160, mx)));
        }}
        onPointerUp={() => {
          const s = start.current;
          const d = dx;
          reset();
          if (!s?.swiping) return;
          if (d >= THRESHOLD) onApprove();
          else if (d <= -THRESHOLD) onDecline();
        }}
        onPointerCancel={reset}
      >
        {children}
      </div>
    </div>
  );
}
