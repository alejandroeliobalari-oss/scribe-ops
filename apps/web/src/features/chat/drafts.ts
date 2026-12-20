/**
 * Chat drafts (docs/adr/0063). A half-written message is kept in this browser at once, and sent to
 * the server a moment after you stop typing, so it's waiting on your other devices too (Ale chose
 * this, 2026-12-19). Text the patient information check would block is never sent: it stays on
 * this device only, and any copy on the server is cleared. Sending the message clears the draft
 * everywhere (the server drops it when the message arrives).
 *
 * Local copies use the same keys as the older per-device drafts (lib/drafts.ts, "chat:<id>"), so
 * drafts written before this change are still found.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChatDraftView } from "@scribe-ops/shared";
import { api, get } from "@/lib/api";
import { useChatBase } from "./api";

const PREFIX = "roster.draft.chat:";
const TTL = 7 * 86_400_000;
const EVENT = "roster:chat-drafts";
/** Send to the server this long after the last key press. */
export const DRAFT_SYNC_MS = 2000;
const draftsKey = ["chat", "drafts"] as const;

export interface ChatDraft {
  body: string;
  /** ms since 1970. */
  at: number;
}

function readLocal(channelId: string): ChatDraft | null {
  try {
    const raw = localStorage.getItem(PREFIX + channelId);
    if (!raw) return null;
    const { text, at } = JSON.parse(raw) as { text: string; at: number };
    if (!text || Date.now() - at > TTL) return null;
    return { body: text, at };
  } catch {
    return null;
  }
}

export function writeLocal(channelId: string, text: string): void {
  try {
    if (text.trim()) localStorage.setItem(PREFIX + channelId, JSON.stringify({ text, at: Date.now() }));
    else localStorage.removeItem(PREFIX + channelId);
  } catch {
    /* storage full or private mode */
  }
  version++;
  window.dispatchEvent(new Event(EVENT));
}

/** Thread drafts: this device only, under their own prefix so Drafts and sent never lists them. */
const THREAD_PREFIX = "roster.draft.chat-thread:";
function readThreadLocal(key: string): string | null {
  try {
    const raw = localStorage.getItem(THREAD_PREFIX + key);
    if (!raw) return null;
    const { text, at } = JSON.parse(raw) as { text: string; at: number };
    return text && Date.now() - at <= TTL ? text : null;
  } catch {
    return null;
  }
}
function writeThreadLocal(key: string, text: string): void {
  try {
    if (text.trim()) localStorage.setItem(THREAD_PREFIX + key, JSON.stringify({ text, at: Date.now() }));
    else localStorage.removeItem(THREAD_PREFIX + key);
  } catch {
    /* storage full or private mode */
  }
}

let version = 0;
let cache: { v: number; map: Map<string, ChatDraft> } | null = null;
function localDrafts(): Map<string, ChatDraft> {
  if (cache?.v === version) return cache.map;
  const map = new Map<string, ChatDraft>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(PREFIX)) continue;
      const id = k.slice(PREFIX.length);
      const d = readLocal(id);
      if (d) map.set(id, d);
    }
  } catch {
    /* no storage */
  }
  cache = { v: version, map };
  return map;
}
function subscribe(cb: () => void) {
  const bump = () => {
    version++;
    cb();
  };
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", bump);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", bump);
  };
}

export function useServerDrafts() {
  const base = useChatBase();
  return useQuery({ queryKey: draftsKey, queryFn: () => get<ChatDraftView[]>(`${base}/drafts`), staleTime: 30_000 });
}

/** Every chat with a draft, this device's and the server's together: the newer copy wins. */
export function useChatDrafts(): Map<string, ChatDraft> {
  const local = useSyncExternalStore(subscribe, localDrafts);
  const server = useServerDrafts().data;
  return useMemo(() => {
    const out = new Map(local);
    for (const s of server ?? []) {
      const at = Date.parse(s.updatedAt);
      const mine = out.get(s.channelId);
      if (!mine || mine.at < at) out.set(s.channelId, { body: s.body, at });
    }
    return out;
  }, [local, server]);
}

/**
 * The composer's draft for one chat. `start` is the draft to show when the chat opens (it may
 * arrive a moment later, once the server answers). Call `typed` with every change and `sent` after
 * sending. A thread's draft (docs/adr/0061) stays on this device and out of Drafts and sent.
 */
export function useComposerDraft(channelId: string, thread: string | null = null) {
  const base = useChatBase();
  const qc = useQueryClient();
  const drafts = useChatDrafts();
  const threadKey = thread ? `${channelId}/${thread}` : null;
  const [threadStart] = useState(() => (threadKey ? readThreadLocal(threadKey) : null));
  const start = threadKey ? threadStart : (drafts.get(channelId)?.body ?? null);
  const timer = useRef(0);
  const pending = useRef<string | null>(null);
  const synced = useRef<string | null>(null);
  synced.current ??= start ?? "";

  const push = useCallback(
    (body: string) => {
      pending.current = null;
      if (body === synced.current) return;
      synced.current = body;
      void api(`${base}/channels/${channelId}/draft`, { method: "PUT", body: JSON.stringify({ body }), keepalive: true })
        .then(() =>
          qc.setQueryData<ChatDraftView[]>(draftsKey, (list) => {
            const rest = (list ?? []).filter((d) => d.channelId !== channelId);
            return body.trim() ? [{ channelId, body, updatedAt: new Date().toISOString() }, ...rest] : rest;
          }),
        )
        .catch(() => {
          synced.current = null;
        });
    },
    [base, channelId, qc],
  );

  // Leaving the chat, or the page: what's waiting goes now.
  useEffect(() => {
    const flush = () => {
      window.clearTimeout(timer.current);
      if (pending.current !== null) push(pending.current);
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [push]);

  const typed = useCallback(
    (text: string, blocked: boolean) => {
      if (threadKey) return writeThreadLocal(threadKey, text);
      writeLocal(channelId, text);
      // Blocked text stays on this device; the server's copy (if any) is cleared.
      pending.current = blocked ? "" : text;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => pending.current !== null && push(pending.current), DRAFT_SYNC_MS);
    },
    [channelId, push, threadKey],
  );

  const sent = useCallback(() => {
    if (threadKey) return writeThreadLocal(threadKey, "");
    window.clearTimeout(timer.current);
    pending.current = null;
    synced.current = "";
    writeLocal(channelId, "");
    // The server drops its copy when the message arrives.
    qc.setQueryData<ChatDraftView[]>(draftsKey, (list) => list?.filter((d) => d.channelId !== channelId));
  }, [channelId, qc, threadKey]);

  return { start, typed, sent };
}

/** Throw a draft away everywhere (from Drafts and sent). */
export function useDiscardDraft() {
  const base = useChatBase();
  const qc = useQueryClient();
  return useCallback(
    (channelId: string) => {
      writeLocal(channelId, "");
      qc.setQueryData<ChatDraftView[]>(draftsKey, (list) => list?.filter((d) => d.channelId !== channelId));
      void api(`${base}/channels/${channelId}/draft`, { method: "PUT", body: JSON.stringify({ body: "" }) }).catch(() => undefined);
    },
    [base, qc],
  );
}
