import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LiveEvent, type LiveEntity } from "@scribe-ops/shared";
import { API_URL } from "./api";

/**
 * Query keys start with the LiveEntity name, e.g. ["shift", { week }].
 * When the server broadcasts a change to an entity, every query under that
 * key is invalidated and refetched, so all open screens and devices stay in sync.
 */
export function liveKey(entity: LiveEntity, ...rest: unknown[]) {
  return [entity, ...rest] as const;
}

export function useLiveSync(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    let ws: WebSocket | null = null;
    let retry = 0;
    let stopped = false;
    let ping: ReturnType<typeof setInterval> | undefined;

    const connect = () => {
      const base = API_URL || window.location.origin;
      ws = new WebSocket(`${base.replace(/^http/, "ws")}/live`);
      ws.onopen = () => {
        retry = 0;
        // Refetch everything after (re)connecting in case events were missed.
        void qc.invalidateQueries();
        ping = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send("ping"), 30_000);
      };
      ws.onmessage = (msg) => {
        if (msg.data === "pong") return;
        const parsed = LiveEvent.safeParse(JSON.parse(String(msg.data)));
        if (!parsed.success) return;
        void qc.invalidateQueries({ queryKey: [parsed.data.entity] });
        // Feature flags are resolved into /api/me.
        if (parsed.data.entity === "feature_flag") void qc.invalidateQueries({ queryKey: ["me"] });
      };
      ws.onclose = () => {
        clearInterval(ping);
        if (!stopped) setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry++));
      };
    };
    connect();
    return () => {
      stopped = true;
      clearInterval(ping);
      ws?.close();
    };
  }, [enabled, qc]);
}
