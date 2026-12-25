import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { readChatSocket, readLiveEvent, type ChatSocketSend, type LiveEntity, type LiveEvent } from "@scribe-ops/shared";
import { API_URL } from "./api";
import { flashShiftSoon } from "./live-flash";
import { catchUpChat, handleChatSocket } from "./chat-live";
import { createLiveRefresh } from "./live-refresh";

/**
 * Query keys start with the LiveEntity name, e.g. ["shift", { week }].
 * When the server broadcasts a change to an entity, every query under that
 * key is invalidated and refetched, so all open screens and devices stay in sync
 * (hidden tabs catch up when they're looked at again: lib/live-refresh.ts).
 */
export function liveKey(entity: LiveEntity, ...rest: unknown[]) {
  return [entity, ...rest] as const;
}

/**
 * Connection status (SHL14): whether live updates are flowing, and since when they stopped.
 * The shell shows "Offline, last updated 2 min ago" from this.
 */
export interface LiveStatus {
  connected: boolean;
  /** When the connection was lost (ms), or null while connected. */
  lostAt: number | null;
}
let status: LiveStatus = { connected: true, lostAt: null };
const statusListeners = new Set<() => void>();
function setStatus(connected: boolean) {
  if (status.connected === connected) return;
  status = { connected, lostAt: connected ? null : Date.now() };
  statusListeners.forEach((l) => l());
}
export const getLiveStatus = () => status;
export function subscribeLiveStatus(cb: () => void): () => void {
  statusListeners.add(cb);
  return () => statusListeners.delete(cb);
}
/** The open socket, for the few things a client says on it (typing, docs/adr/0060). */
let current: WebSocket | null = null;
/** Send on the live socket if it's open; dropped otherwise (typing is best effort). */
export function liveSend(m: ChatSocketSend): void {
  if (current?.readyState === WebSocket.OPEN) current.send(JSON.stringify(m));
}

/** Try to reconnect now instead of waiting for the next retry. */
export const reconnectLive = () => window.dispatchEvent(new Event("roster:reconnect"));

export function useLiveSync(enabled: boolean, myUserId?: string) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const refresh = createLiveRefresh(qc);
    let ws: WebSocket | null = null;
    let retry = 0;
    let stopped = false;
    let ping: ReturnType<typeof setInterval> | undefined;
    let opened = false;

    let since = Date.now();
    const connect = () => {
      if (!opened) since = Date.now();
      const base = API_URL || window.location.origin;
      ws = new WebSocket(`${base.replace(/^http/, "ws")}/live`);
      current = ws;
      ws.onopen = () => {
        retry = 0;
        setStatus(true);
        // Refetch everything after reconnecting in case events were missed. On the first
        // connection, only lists older than this connection that aren't loading already: asking
        // for everything again doubled every request at start-up.
        // Chat conversations ask only for what they missed (docs/adr/0060) instead of reloading.
        if (opened) {
          void qc.invalidateQueries({ predicate: (q) => !(q.queryKey[0] === "chat" && q.queryKey[1] === "messages") });
          catchUpChat(qc);
        } else void qc.invalidateQueries({ predicate: (q) => q.state.dataUpdatedAt < since && q.state.fetchStatus !== "fetching" });
        opened = true;
        ping = setInterval(() => ws?.readyState === WebSocket.OPEN && ws.send("ping"), 30_000);
      };
      ws.onmessage = (msg) => {
        if (msg.data === "pong") return;
        let data: unknown;
        try {
          data = JSON.parse(String(msg.data));
        } catch {
          return;
        }
        const chat = readChatSocket(data);
        if (chat) return handleChatSocket(qc, chat, myUserId);
        const ev: LiveEvent | null = readLiveEvent(data);
        if (!ev) return;
        if (ev.entity === "chat") return chatEvent(qc, ev);
        // MOT5: someone else changed a shift: flash it, with their initials, once it's redrawn.
        if (ev.entity === "shift" && ev.op !== "delete" && ev.by && ev.by.id !== myUserId) {
          const { id, by } = ev;
          refresh.changed("shift", () => flashShiftSoon(id, by.initials));
        } else refresh.changed(ev.entity);
        // A new direct message to me shows up as a notification first (features/chat).
        if (ev.entity === "notification") void qc.invalidateQueries({ queryKey: ["chat", "channels"] });
        // Feature flags and the company's words (docs/adr/0066; role renames come as "team") are resolved into /api/me.
        if (ev.entity === "feature_flag" || ev.entity === "words" || ev.entity === "team" || ev.entity === "company") void qc.invalidateQueries({ queryKey: ["me"] });
      };
      ws.onclose = () => {
        clearInterval(ping);
        if (stopped) return;
        setStatus(false);
        // Random spread, so a publish that drops every screen at once doesn't bring them all back in the same second.
        timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry++) * (0.5 + Math.random()));
      };
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const now = () => {
      if (stopped || ws?.readyState === WebSocket.CONNECTING) return;
      if (ws?.readyState === WebSocket.OPEN) {
        setStatus(true);
        void qc.invalidateQueries();
        return;
      }
      clearTimeout(timer);
      retry = 0;
      connect();
    };
    // Back online or asked to retry: reconnect at once (onopen refetches everything).
    window.addEventListener("online", now);
    window.addEventListener("roster:reconnect", now);
    const offline = () => setStatus(false);
    window.addEventListener("offline", offline);
    connect();
    return () => {
      stopped = true;
      refresh.stop();
      clearTimeout(timer);
      window.removeEventListener("online", now);
      window.removeEventListener("roster:reconnect", now);
      window.removeEventListener("offline", offline);
      clearInterval(ping);
      ws?.close();
      current = null;
    };
  }, [enabled, qc, myUserId]);
}

/**
 * Chat channels made, renamed or archived (docs/adr/0024): told to everyone with the channel id
 * only. Messages themselves come as chat socket messages (lib/chat-live.ts, docs/adr/0060).
 */
function chatEvent(qc: QueryClient, e: LiveEvent): void {
  const mine = qc.getQueryData<{ id: string }[]>(["chat", "channels"])?.some((c) => c.id === e.id);
  if (!mine && e.op !== "create") return;
  void qc.invalidateQueries({ queryKey: ["chat", "channels"] });
  void qc.invalidateQueries({ queryKey: ["chat", "messages", e.id] });
  void qc.invalidateQueries({ queryKey: ["chat", "pinned", e.id] });
}
