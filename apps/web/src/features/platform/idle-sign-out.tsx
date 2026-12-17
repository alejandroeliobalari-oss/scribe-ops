/**
 * Owned by workstream 1 (platform). Signs the person out after the idle time in Settings >
 * Security, when the "Idle sign-out" Feature Flag is on (docs/adr/0016). The API enforces the
 * same limit; this makes the shared clinic computer show the sign-in page instead of stale data.
 */
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { post } from "@/lib/api";
import { useMe } from "@/lib/auth";

const EVENTS = ["pointerdown", "keydown", "scroll", "touchstart"] as const;

export function IdleSignOut() {
  const minutes = useMe().idleTimeoutMinutes;
  const qc = useQueryClient();
  useEffect(() => {
    if (!minutes) return;
    const limit = minutes * 60_000;
    const key = "roster:last-active";
    // Shared across tabs, so activity in one tab keeps the others signed in.
    const mark = () => localStorage.setItem(key, String(Date.now()));
    mark();
    let last = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - last > 15_000) {
        last = now;
        mark();
      }
    };
    for (const e of EVENTS) window.addEventListener(e, onActivity, { passive: true });
    const timer = setInterval(async () => {
      const lastActive = Number(localStorage.getItem(key) ?? Date.now());
      if (Date.now() - lastActive < limit) return;
      clearInterval(timer);
      await post("/auth/logout").catch(() => undefined);
      qc.clear();
      window.location.assign("/login?error=idle");
    }, 30_000);
    return () => {
      clearInterval(timer);
      for (const e of EVENTS) window.removeEventListener(e, onActivity);
    };
  }, [minutes, qc]);
  return null;
}
