/**
 * Two quiet notices the shell shows above everything:
 * - SHL14 connection status: when live updates stop, "Offline. Last updated 2 min ago" with Try
 *   again; when the connection is back, every list refreshes (lib/live.ts).
 * - PUB7 new version: "A new version of Roster is ready" with Reload, instead of the installed app
 *   quietly showing an old screen until it's reopened.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { RotateCcw, Sparkles, WifiOff, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getLiveStatus, reconnectLive, subscribeLiveStatus } from "@/lib/live";
import { isUpdateReady, onUpdateReady } from "@/lib/sw-register";
import { cn } from "@/lib/utils";

/** Short drops (a tunnel, a deploy) aren't worth a notice. */
const GRACE_MS = 8_000;

function ago(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "less than a minute ago";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return `${h} hour${h === 1 ? "" : "s"} ago`;
}

export function ConnectionStatus({ className }: { className?: string }) {
  const status = useSyncExternalStore(subscribeLiveStatus, getLiveStatus, getLiveStatus);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (status.connected) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    setNow(Date.now());
    return () => clearInterval(t);
  }, [status.connected]);
  const show = !status.connected && status.lostAt !== null && (now - status.lostAt >= GRACE_MS || !navigator.onLine);
  // Re-render once the grace period passes.
  useEffect(() => {
    if (status.connected || show || status.lostAt === null) return;
    const t = setTimeout(() => setNow(Date.now()), GRACE_MS - (Date.now() - status.lostAt) + 50);
    return () => clearTimeout(t);
  }, [status, show]);
  return (
    <div role="status" aria-live="polite" className={cn(!show && "sr-only", className)}>
      {show && (
        <div className="bg-muted text-foreground flex flex-wrap items-center gap-x-3 gap-y-1 rounded-control border px-3 py-2 text-sm">
          <WifiOff className="text-muted-foreground size-4 shrink-0" aria-hidden />
          <span className="flex-1">
            <span className="font-medium">{navigator.onLine ? "Not connected to Roster." : "Offline."}</span> Last updated {ago(now - status.lostAt!)}; changes made elsewhere won't show until you're back.
          </span>
          <Button size="sm" variant="outline" onClick={reconnectLive}>
            <RotateCcw /> Try again
          </Button>
        </div>
      )}
    </div>
  );
}

export function UpdatePrompt() {
  const [ready, setReady] = useState(isUpdateReady);
  const [later, setLater] = useState(false);
  useEffect(() => onUpdateReady(() => setReady(true)), []);
  if (!ready || later) return null;
  return (
    <div
      role="status"
      className="bg-popover text-popover-foreground fixed inset-x-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-toast flex items-center gap-stack rounded-card border p-3 shadow-raised md:inset-x-auto md:right-6 md:bottom-6 md:w-96"
    >
      <Sparkles className="text-brand size-4 shrink-0" aria-hidden />
      <p className="flex-1 text-sm">A new version of Roster is ready.</p>
      <Button size="sm" onClick={() => window.location.reload()}>
        Reload
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="Not now" onClick={() => setLater(true)}>
        <X />
      </Button>
    </div>
  );
}
