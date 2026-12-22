/**
 * Wall display (TAB9): Today full screen in large type for an office screen. Refreshes every 30
 * seconds on its own; Esc or Exit returns to the normal page.
 */
import { useEffect, useRef, useState } from "react";
import { Minimize2 } from "lucide-react";
import { type TodayView, dateFormat } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { orgZone } from "@/lib/org-zone";

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function Block({ title, rows, empty }: { title: string; rows: { id: string; title: string; detail: string | null }[]; empty: string }) {
  return (
    <section aria-label={title} className="bg-card min-h-0 overflow-hidden rounded-card border p-6">
      <h2 className="mb-3 flex items-baseline justify-between gap-stack text-2xl font-semibold">
        {title}
        <span className={rows.length ? "text-warning-foreground tabular-nums" : "text-success tabular-nums"}>{rows.length}</span>
      </h2>
      {rows.length ? (
        <ul className="space-y-2 text-xl">
          {rows.slice(0, 8).map((r) => (
            <li key={r.id}>
              <span className="font-medium">{r.title}</span>
              {r.detail && <span className="text-muted-foreground"> · {r.detail}</span>}
            </li>
          ))}
          {rows.length > 8 && <li className="text-muted-foreground">And {rows.length - 8} more</li>}
        </ul>
      ) : (
        <p className="text-muted-foreground text-xl">{empty}</p>
      )}
    </section>
  );
}

export function WallDisplay({ today: t, sentence, zoneNote, onExit }: { today: TodayView | undefined; sentence: string | null; zoneNote: string | null; onExit: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const now = useClock();
  useEffect(() => {
    // Full screen where the browser allows it; the overlay covers the app either way.
    root.current?.requestFullscreen?.().catch(() => undefined);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onExit();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [onExit]);
  const time = dateFormat("en-US", { timeZone: orgZone(), hour: "numeric", minute: "2-digit" }).format(now);
  return (
    <div ref={root} role="region" aria-label="Today on the wall" className="bg-background fixed inset-0 z-command flex flex-col gap-6 overflow-auto p-8">
      <header className="flex flex-wrap items-start justify-between gap-group">
        <div>
          <p className="text-muted-foreground text-xl">
            {t?.dateLabel ?? ""} · <span className="tabular-nums">{time}</span>
          </p>
          <h1 className="font-title text-4xl font-semibold text-balance">{sentence ?? "Loading…"}</h1>
          {zoneNote && <p className="text-muted-foreground mt-1 text-base">{zoneNote}</p>}
        </div>
        <Button variant="outline" onClick={onExit}>
          <Minimize2 /> Exit wall display
        </Button>
      </header>
      {t && (
        <div className="grid flex-1 gap-6 lg:grid-cols-3">
          <Block title="Call-outs today" rows={t.callOuts} empty="No call-outs." />
          <Block title="Not clocked in" rows={t.notClockedIn} empty="Everyone is in." />
          <Block title="Open in the next 48 hours" rows={t.openSoon} empty="Every shift has a scribe." />
        </div>
      )}
      <p className="text-muted-foreground text-sm">Refreshes every 30 seconds. Press Esc to leave.</p>
    </div>
  );
}
