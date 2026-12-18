/**
 * Signs the person out after the idle time in Settings > Security (docs/adr/0016). The API
 * enforces the same limit; this makes the shared clinic computer show the sign-in page instead of
 * stale data. Two minutes before, a dialog warns with "Stay signed in" (ACC9). After sign-in the
 * person returns to the page they were on (PUB2).
 */
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { post } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { clearPersistedCache } from "@/lib/query-persist";
import { markSigningOut, rememberReturnTo } from "@/lib/session";

const EVENTS = ["pointerdown", "keydown", "scroll", "touchstart"] as const;
const KEY = "roster:last-active";
/** How long before sign-out the warning shows. */
export const WARN_MS = 2 * 60_000;

const lastActive = () => Number(localStorage.getItem(KEY) ?? Date.now());
const mark = () => localStorage.setItem(KEY, String(Date.now()));

export function IdleSignOut() {
  const minutes = useMe().idleTimeoutMinutes;
  const qc = useQueryClient();
  /** Seconds left, while the warning shows. */
  const [left, setLeft] = useState<number | null>(null);

  useEffect(() => {
    if (!minutes) return;
    const limit = minutes * 60_000;
    // Shared across tabs, so activity in one tab keeps the others signed in.
    mark();
    let last = 0;
    let warning = false;
    const onActivity = () => {
      // While the warning shows, only "Stay signed in" counts: a stray scroll shouldn't hide it.
      if (warning) return;
      const now = Date.now();
      if (now - last > 15_000) {
        last = now;
        mark();
      }
    };
    for (const e of EVENTS) window.addEventListener(e, onActivity, { passive: true });
    const timer = setInterval(async () => {
      const idle = Date.now() - lastActive();
      if (idle >= limit) {
        clearInterval(timer);
        markSigningOut();
        rememberReturnTo();
        clearPersistedCache();
        await post("/auth/logout").catch(() => undefined);
        qc.clear();
        window.location.assign(`/login?error=idle&minutes=${minutes}`);
        return;
      }
      warning = idle >= limit - WARN_MS;
      setLeft(warning ? Math.max(0, Math.ceil((limit - idle) / 1000)) : null);
    }, 1000);
    return () => {
      clearInterval(timer);
      for (const e of EVENTS) window.removeEventListener(e, onActivity);
    };
  }, [minutes, qc]);

  const stay = () => {
    mark();
    setLeft(null);
  };

  return (
    <Dialog open={left !== null} onOpenChange={(o) => !o && stay()} dirty={false} role="alertdialog" aria-labelledby="idle-title" className="sm:max-w-sm">
      <DialogHeader>
        <DialogTitle id="idle-title">Still there?</DialogTitle>
        <DialogDescription>
          For privacy on shared computers, Roster signs you out in{" "}
          <span className="font-medium tabular-nums">
            {left !== null ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : ""}
          </span>
          . Anything unsaved on this page is lost.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button onClick={stay} autoFocus>
          Stay signed in
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
