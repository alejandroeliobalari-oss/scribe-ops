import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * TOK6 and TAB5: one two-pane layout (Calendar with its open-shifts panel, Scribes, Providers, Chat).
 * The side panel is 360px by default (--panel-width), can be dragged wider or narrower (or moved
 * with the arrow keys on the handle), and remembers its width per `id`. Below `stackBelow` px of
 * container width the panes stack: main first, then the panel.
 *
 *   <SplitPane id="calendar" side={<OpenShiftsPanel />} sideLabel="Open shifts">{week}</SplitPane>
 */
const KEY = (id: string) => `roster.pane.${id}`;
const DEFAULT = 360;

export function SplitPane({
  id,
  side,
  sideLabel,
  sidePosition = "end",
  showSide = true,
  min = 280,
  max = 560,
  stackBelow = 900,
  className,
  children,
}: {
  /** Remembers the width under this name. */
  id: string;
  side: React.ReactNode;
  /** Names the panel landmark, e.g. "Open shifts". */
  sideLabel: string;
  sidePosition?: "start" | "end";
  showSide?: boolean;
  min?: number;
  max?: number;
  stackBelow?: number;
  className?: string;
  children: React.ReactNode;
}) {
  const root = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(() => {
    const saved = Number(typeof localStorage !== "undefined" ? localStorage.getItem(KEY(id)) : NaN);
    return Number.isFinite(saved) && saved >= min && saved <= max ? saved : DEFAULT;
  });
  const [stacked, setStacked] = React.useState(false);
  React.useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setStacked((e?.contentRect.width ?? 0) < stackBelow));
    ro.observe(el);
    return () => ro.disconnect();
  }, [stackBelow]);
  const save = (w: number) => {
    const v = Math.round(Math.min(max, Math.max(min, w)));
    setWidth(v);
    try {
      localStorage.setItem(KEY(id), String(v));
    } catch {
      /* private mode */
    }
  };
  const drag = React.useRef<{ x: number; w: number } | null>(null);
  const dir = sidePosition === "end" ? -1 : 1;

  const panel = showSide && (
    <aside aria-label={sideLabel} className={cn("min-w-0", stacked ? "w-full" : "shrink-0")} style={stacked ? undefined : { width }}>
      {side}
    </aside>
  );
  const handle = showSide && !stacked && (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${sideLabel}`}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, w: width };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const w = drag.current.w + dir * (e.clientX - drag.current.x);
        setWidth(Math.min(max, Math.max(min, w)));
      }}
      onPointerUp={() => {
        if (drag.current) save(width);
        drag.current = null;
      }}
      onDoubleClick={() => save(DEFAULT)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 48 : 16;
        // The arrow moves the handle: towards the panel makes it narrower.
        if (e.key === "ArrowLeft") save(width - dir * step);
        else if (e.key === "ArrowRight") save(width + dir * step);
        else if (e.key === "Home") save(min);
        else if (e.key === "End") save(max);
        else return;
        e.preventDefault();
      }}
      className="group/handle hover:bg-accent relative w-2 shrink-0 cursor-col-resize touch-none self-stretch rounded-sm"
    >
      <span className="bg-border group-hover/handle:bg-foreground/30 absolute inset-y-0 left-1/2 w-px -translate-x-1/2" aria-hidden />
    </div>
  );
  return (
    <div
      ref={root}
      data-slot="split-pane"
      style={{ ["--panel-width" as string]: `${width}px` }}
      className={cn("flex min-w-0 gap-2", stacked ? "flex-col gap-4" : "items-start", className)}
    >
      {sidePosition === "start" && !stacked && panel}
      {sidePosition === "start" && handle}
      <div className="min-w-0 flex-1">{children}</div>
      {sidePosition === "end" && handle}
      {(sidePosition === "end" || stacked) && panel}
    </div>
  );
}
