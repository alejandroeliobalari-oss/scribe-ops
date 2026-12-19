/**
 * Chat on the live socket (docs/adr/0060). Start-up code (lib/live.ts calls it), so no zod and
 * no chat page code here.
 *
 * - A new message arrives whole: it's added to the open conversation and the chat list at once,
 *   with no refetch.
 * - After a dropped connection each loaded conversation asks only for what it missed (?after=).
 * - Typing and online status are kept in memory for the screens that show them.
 */
import { useSyncExternalStore } from "react";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { TYPING_SHOWN_MS, type ChatChannelView, type ChatMessagesPage, type ChatMessageView, type ChatSocketMessage } from "@scribe-ops/shared";
import { get } from "./api";

type Pages = InfiniteData<ChatMessagesPage, string>;

/** /api/chat or /api/portal/chat, set by the chat queries (features/chat/api.ts). */
let base = "/api/chat";
export const setChatBase = (b: string) => void (base = b);
/** The conversation on screen: its new messages don't count as unread. */
let openChannel: string | null = null;
export const setOpenChannel = (id: string | null) => void (openChannel = id);

/** Something that waits for a message the server confirmed (the outbox, features/chat/outbox.ts). */
type Confirmed = (m: ChatMessageView) => void;
const confirmed = new Set<Confirmed>();
export function onConfirmed(cb: Confirmed): () => void {
  confirmed.add(cb);
  return () => confirmed.delete(cb);
}

export function handleChatSocket(qc: QueryClient, e: ChatSocketMessage, me: string | undefined): void {
  switch (e.t) {
    case "chat.msg":
      return addMessage(qc, { ...e.m, mine: !!me && e.m.authorUserId === me }, true);
    case "chat.ch":
      void qc.invalidateQueries({ queryKey: ["chat", "messages", e.ch] });
      void qc.invalidateQueries({ queryKey: ["chat", "pinned", e.ch] });
      void qc.invalidateQueries({ queryKey: ["chat", "channels"] });
      return;
    case "typing":
      if (e.u !== me) setTyping(e.ch, e.u, e.n);
      return;
    case "presence":
      setOnline(e.u, e.on);
      return;
    case "presence.all":
      online = new Set(e.ids);
      emit();
      return;
  }
}

/**
 * Puts a message in its conversation (once, by id) and updates the chat list. Used for live
 * messages and for my own send coming back from the server.
 */
export function addMessage(qc: QueryClient, m: ChatMessageView, live = false): void {
  const key = ["chat", "messages", m.channelId];
  const data = qc.getQueryData<Pages>(key);
  let gap = false;
  if (data?.pages.length) {
    const have = data.pages.some((p) => p.messages.some((x) => x.id === m.id));
    if (!have) {
      const newest = data.pages[0]!;
      const top = newest.messages.reduce((n, x) => Math.max(n, x.seq), 0);
      gap = top > 0 && m.seq > top + 1;
      const messages = [...newest.messages, m].sort((a, b) => a.seq - b.seq);
      qc.setQueryData<Pages>(key, { ...data, pages: [{ ...newest, messages }, ...data.pages.slice(1)] });
    }
  }
  clearTyping(m.channelId, m.authorUserId);
  confirmed.forEach((cb) => cb(m));
  // Missed one in between (a dropped socket): fetch just what's missing.
  if (gap) void catchUpChannel(qc, m.channelId);
  const list = qc.getQueryData<ChatChannelView[]>(["chat", "channels"]);
  const at = list?.findIndex((c) => c.id === m.channelId) ?? -1;
  if (!list || at < 0) {
    // A conversation I don't have in my list yet (a new direct message): reload the list.
    if (live) void qc.invalidateQueries({ queryKey: ["chat", "channels"] });
    return;
  }
  const c = list[at]!;
  // Already counted (the same message twice, or the list was loaded after it).
  if (m.seq <= c.lastSeq && !m.mine) return;
  const counts = !m.mine && openChannel !== m.channelId && m.seq > c.lastReadSeq;
  const next: ChatChannelView = {
    ...c,
    lastSeq: Math.max(c.lastSeq, m.seq),
    lastReadSeq: m.mine ? Math.max(c.lastReadSeq, m.seq) : c.lastReadSeq,
    unread: counts ? Math.min(99, c.unread + 1) : c.unread,
    lastMessage: m.seq >= c.lastSeq ? { preview: (m.body ?? "").replace(/\s+/g, " ").slice(0, 80), authorName: m.authorName, at: m.createdAt } : c.lastMessage,
  };
  qc.setQueryData<ChatChannelView[]>(["chat", "channels"], [...list.slice(0, at), next, ...list.slice(at + 1)]);
}

/** Ask a loaded conversation for what it missed. Too much missed: reload its newest page. */
export async function catchUpChannel(qc: QueryClient, channelId: string): Promise<void> {
  const key = ["chat", "messages", channelId];
  const data = qc.getQueryData<Pages>(key);
  const top = data?.pages[0]?.messages.reduce((n, x) => Math.max(n, x.seq), 0) ?? 0;
  if (!data || !top) return void qc.invalidateQueries({ queryKey: key });
  try {
    const page = await get<ChatMessagesPage>(`${base}/channels/${channelId}/messages?after=${top}`);
    if (page.more) return void qc.invalidateQueries({ queryKey: key });
    for (const m of page.messages) addMessage(qc, m);
  } catch {
    void qc.invalidateQueries({ queryKey: key });
  }
}

/** After the socket comes back: each loaded conversation catches up; the list and pins reload. */
export function catchUpChat(qc: QueryClient): void {
  for (const q of qc.getQueryCache().findAll({ queryKey: ["chat", "messages"] })) {
    const id = q.queryKey[2];
    if (typeof id === "string") void catchUpChannel(qc, id);
  }
}

// ---- Typing and online, in memory -------------------------------------------------------

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

/** channel -> user -> { name, until } */
let typing = new Map<string, Map<string, { n: string; until: number }>>();
let online = new Set<string>();
let sweep: ReturnType<typeof setTimeout> | undefined;

function setTyping(ch: string, u: string, n: string) {
  typing = new Map(typing);
  const inCh = new Map(typing.get(ch) ?? []);
  inCh.set(u, { n, until: Date.now() + TYPING_SHOWN_MS });
  typing.set(ch, inCh);
  emit();
  clearTimeout(sweep);
  sweep = setTimeout(expireTyping, TYPING_SHOWN_MS + 50);
}
function clearTyping(ch: string, u: string | null) {
  if (!u || !typing.get(ch)?.has(u)) return;
  typing = new Map(typing);
  const inCh = new Map(typing.get(ch));
  inCh.delete(u);
  typing.set(ch, inCh);
  emit();
}
function expireTyping() {
  const now = Date.now();
  let changed = false;
  const next = new Map<string, Map<string, { n: string; until: number }>>();
  for (const [ch, who] of typing) {
    const kept = new Map([...who].filter(([, v]) => v.until > now));
    if (kept.size !== who.size) changed = true;
    if (kept.size) next.set(ch, kept);
  }
  if (changed) {
    typing = next;
    emit();
  }
  if (next.size) sweep = setTimeout(expireTyping, 1000);
}
function setOnline(u: string, on: boolean) {
  if (online.has(u) === on) return;
  online = new Set(online);
  if (on) online.add(u);
  else online.delete(u);
  emit();
}

const noOne: string[] = [];
let typingCache = new Map<string, { from: unknown; names: string[] }>();
/** Names of people typing in a channel right now. */
export function useTyping(channelId: string): string[] {
  return useSyncExternalStore(subscribe, () => {
    const who = typing.get(channelId);
    if (!who?.size) return noOne;
    const hit = typingCache.get(channelId);
    if (hit?.from === who) return hit.names;
    const names = [...who.values()].map((v) => v.n);
    typingCache = new Map(typingCache).set(channelId, { from: who, names });
    return names;
  });
}

/** Whether someone has Roster open right now. */
export function useOnline(userId: string | null | undefined): boolean {
  return useSyncExternalStore(subscribe, () => !!userId && online.has(userId));
}
export function useOnlineCount(ids: readonly string[]): number {
  return useSyncExternalStore(subscribe, () => ids.reduce((n, id) => n + (online.has(id) ? 1 : 0), 0));
}
