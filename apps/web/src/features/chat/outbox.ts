/**
 * Instant send (docs/adr/0060). A message shows the moment you send it, marked "Sending", and
 * waits here (kept in this browser) until the server has it. Each send carries a key made on the
 * device, so sending again after a dropped connection never saves it twice. Messages written
 * offline go out when the connection is back; one the server refused stays with the reason.
 */
import { useEffect, useSyncExternalStore } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { ChatMessageView } from "@scribe-ops/shared";
import { ApiError, post } from "@/lib/api";
import { addMessage, onConfirmed } from "@/lib/chat-live";
import { patientInfoMessage } from "@/lib/patient-info";

export interface OutboxItem {
  sendKey: string;
  userId: string;
  channelId: string;
  body?: string;
  shiftId?: string;
  /** A reply in this thread (docs/adr/0061). */
  parentId?: string;
  /** When it was written (shown as its time until the server's copy replaces it). */
  at: string;
  state: "sending" | "failed";
  /** Refused by the server (patient information, no longer allowed): won't be retried by itself. */
  refused?: string;
}

const KEY = "roster.chat.outbox";
const listeners = new Set<() => void>();
let items: OutboxItem[] = load();

function load(): OutboxItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as OutboxItem[];
    // A send interrupted by a reload is retried, never lost.
    return Array.isArray(v) ? v.map((i) => ({ ...i, state: i.state === "sending" ? "failed" : i.state })) : [];
  } catch {
    return [];
  }
}
function save(next: OutboxItem[]) {
  items = next;
  try {
    if (next.length) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: kept in memory only */
  }
  listeners.forEach((l) => l());
}
const set = (key: string, patch: Partial<OutboxItem>) => save(items.map((i) => (i.sendKey === key ? { ...i, ...patch } : i)));
export const removeFromOutbox = (key: string) => save(items.filter((i) => i.sendKey !== key));

// The server's copy came back (live or from the send itself): the waiting copy goes.
onConfirmed((m) => {
  if (m.mine && m.sendKey && items.some((i) => i.sendKey === m.sendKey)) removeFromOutbox(m.sendKey);
});

export function newSendKey(): string {
  return (crypto.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9]/g, "").slice(0, 32).padEnd(16, "0");
}

const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const none: OutboxItem[] = [];
const cache = new Map<string, { from: OutboxItem[]; user: string; out: OutboxItem[] }>();
/** My messages in this channel (or, given a thread, in that thread) still waiting for the server, oldest first. */
export function useOutbox(channelId: string, userId: string, thread: string | null = null): OutboxItem[] {
  const where = `${channelId}:${thread ?? ""}`;
  return useSyncExternalStore(subscribe, () => {
    const hit = cache.get(where);
    if (hit && hit.from === items && hit.user === userId) return hit.out;
    const out = items.filter((i) => i.channelId === channelId && i.userId === userId && (i.parentId ?? null) === thread);
    cache.set(where, { from: items, user: userId, out: out.length ? out : none });
    return cache.get(where)!.out;
  });
}

/** Sends one waiting message. Resolves with the server's copy, or null when it's still waiting. */
export async function deliver(qc: QueryClient, base: string, key: string): Promise<ChatMessageView | null> {
  const item = items.find((i) => i.sendKey === key);
  if (!item || item.refused) return null;
  set(key, { state: "sending" });
  try {
    const view = await post<ChatMessageView>(`${base}/channels/${item.channelId}/messages`, {
      sendKey: item.sendKey,
      ...(item.body ? { body: item.body } : {}),
      ...(item.shiftId ? { shiftId: item.shiftId } : {}),
      ...(item.parentId ? { parentId: item.parentId } : {}),
    });
    addMessage(qc, view);
    removeFromOutbox(key);
    return view;
  } catch (e) {
    const refused = e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
    set(key, { state: "failed", ...(refused ? { refused: refusedReason(e) } : {}) });
    if (refused) throw e;
    return null;
  }
}

function refusedReason(e: ApiError): string {
  return patientInfoMessage(e) ?? (e.status === 409 ? "That shift can't be shared any more." : e.status === 403 ? "You can't post here any more." : "Couldn't send this message.");
}

/** Puts a message in the outbox and sends it. Throws only when the server refuses it. */
export function queueSend(qc: QueryClient, base: string, item: Omit<OutboxItem, "state" | "at" | "sendKey">): Promise<ChatMessageView | null> {
  const sendKey = newSendKey();
  save([...items, { ...item, sendKey, at: new Date().toISOString(), state: "sending" }]);
  return deliver(qc, base, sendKey);
}

/** Sends everything still waiting: when the page opens, the connection comes back, or the tab returns. */
export function useOutboxFlusher(base: string, userId: string): void {
  const qc = useQueryClient();
  useEffect(() => {
    const flush = () => {
      if (!navigator.onLine) return;
      for (const i of items) if (i.userId === userId && i.state === "failed" && !i.refused) void deliver(qc, base, i.sendKey);
    };
    flush();
    const timer = setInterval(flush, 15_000);
    window.addEventListener("online", flush);
    window.addEventListener("roster:reconnect", flush);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", flush);
      window.removeEventListener("roster:reconnect", flush);
    };
  }, [qc, base, userId]);
}
