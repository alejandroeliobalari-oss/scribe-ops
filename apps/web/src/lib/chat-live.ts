/**
 * Chat on the live socket (docs/adr/0060). Start-up code (lib/live.ts calls it), so no zod and
 * no chat page code here.
 *
 * - A new message arrives whole: it's added to the open conversation and the chat list at once,
 *   with no refetch.
 * - After a dropped connection each loaded conversation asks only for what it missed (?after=).
 * - Typing and online status are kept in memory for the screens that show them.
 * - Thread replies (docs/adr/0061) go into their thread, and bump the reply count on the message
 *   they answer; edits, reactions and removals arrive as a patch to one message.
 */
import { useSyncExternalStore } from "react";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import {
  TYPING_SHOWN_MS,
  type ChatChannelView,
  type ChatMessagePatch,
  type ChatMessagesPage,
  type ChatMessageView,
  type ChatRootUpdate,
  type ChatSocketMessage,
  type ChatThreadPage,
  type ChatThreadView,
} from "@scribe-ops/shared";
import { get } from "./api";

type Pages = InfiniteData<ChatMessagesPage, string>;

/** /api/chat or /api/portal/chat, set by the chat queries (features/chat/api.ts). */
let base = "/api/chat";
export const setChatBase = (b: string) => void (base = b);
/** The conversation on screen: its new messages don't count as unread. */
let openChannel: string | null = null;
export const setOpenChannel = (id: string | null) => void (openChannel = id);
/** The thread on screen: its new replies don't count as unread. */
let openThread: string | null = null;
export const setOpenThread = (id: string | null) => void (openThread = id);

/** Highest message number seen per channel, replies included: a jump means something was missed. */
const seen = new Map<string, number>();
/** Replies already added to their root's count (my own send can come back twice: live and from the POST). */
const counted = new Set<string>();

type ThreadsData = { threads: ChatThreadView[]; unreadThreads: number };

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
      return addMessage(qc, { ...e.m, mine: !!me && e.m.authorUserId === me }, true, e.root, me);
    case "chat.upd":
      return patchMessage(qc, e.ch, e.id, e.p, me);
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
export function addMessage(qc: QueryClient, m: ChatMessageView, live = false, root?: ChatRootUpdate, me?: string): void {
  const key = ["chat", "messages", m.channelId];
  const data = qc.getQueryData<Pages>(key);
  const top = Math.max(seen.get(m.channelId) ?? 0, data?.pages[0]?.messages.reduce((n, x) => Math.max(n, x.seq), 0) ?? 0);
  // Missed one in between (a dropped socket)? Replies take numbers too, so count from everything seen.
  const gap = live && top > 0 && m.seq > top + 1;
  if (m.seq) seen.set(m.channelId, Math.max(top, m.seq));
  if (m.parentId) {
    addReply(qc, m, root, me);
  } else if (data?.pages.length) {
    const have = data.pages.some((p) => p.messages.some((x) => x.id === m.id));
    if (!have) {
      const newest = data.pages[0]!;
      const messages = [...newest.messages, m].sort((a, b) => a.seq - b.seq);
      qc.setQueryData<Pages>(key, { ...data, pages: [{ ...newest, messages }, ...data.pages.slice(1)] });
    }
  }
  clearTyping(m.channelId, m.authorUserId);
  confirmed.forEach((cb) => cb(m));
  // Missed one in between (a dropped socket): fetch just what's missing.
  if (gap) void catchUpChannel(qc, m.channelId, top);
  if (m.parentId) {
    // A reply moves the channel's number on, but not its preview or unread count.
    const list = qc.getQueryData<ChatChannelView[]>(["chat", "channels"]);
    if (list) qc.setQueryData<ChatChannelView[]>(["chat", "channels"], list.map((c) => (c.id === m.channelId ? { ...c, lastSeq: Math.max(c.lastSeq, m.seq) } : c)));
    return;
  }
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

/** Applies a change to a message wherever it is shown: its channel, its thread, pins, Threads. */
export function updateMessage(qc: QueryClient, channelId: string, id: string, fn: (m: ChatMessageView) => ChatMessageView): void {
  const one = (m: ChatMessageView) => (m.id === id ? fn(m) : m);
  const key = ["chat", "messages", channelId];
  const data = qc.getQueryData<Pages>(key);
  if (data?.pages.some((p) => p.messages.some((x) => x.id === id))) {
    qc.setQueryData<Pages>(key, { ...data, pages: data.pages.map((p) => ({ ...p, messages: p.messages.map(one) })) });
  }
  for (const q of qc.getQueryCache().findAll({ queryKey: ["chat", "thread"] })) {
    const t = q.state.data as ChatThreadPage | undefined;
    if (t && (t.root.id === id || t.replies.some((r) => r.id === id))) qc.setQueryData<ChatThreadPage>(q.queryKey, { ...t, root: one(t.root), replies: t.replies.map(one) });
  }
  const pins = qc.getQueryData<ChatMessageView[]>(["chat", "pinned", channelId]);
  if (pins?.some((x) => x.id === id)) qc.setQueryData(["chat", "pinned", channelId], pins.map(one));
  const threads = qc.getQueryData<ThreadsData>(["chat", "threads"]);
  if (threads?.threads.some((t) => t.root.id === id || t.latest.some((r) => r.id === id))) {
    qc.setQueryData<ThreadsData>(["chat", "threads"], { ...threads, threads: threads.threads.map((t) => ({ ...t, root: one(t.root), latest: t.latest.map(one) })) });
  }
}

/** A live patch: edited words, reactions (each screen works out which are mine), or a removal. */
export function patchMessage(qc: QueryClient, channelId: string, id: string, p: ChatMessagePatch, me: string | undefined): void {
  updateMessage(qc, channelId, id, (m) => {
    const next: ChatMessageView = { ...m };
    if (p.body !== undefined) next.body = p.body;
    if (p.editedAt !== undefined) next.editedAt = p.editedAt;
    if (p.removedBy !== undefined) {
      next.removedBy = p.removedBy;
      if (p.removedBy) Object.assign(next, { shift: null, pinnedAt: null });
    }
    if (p.reactions) {
      next.reactions = p.reactions.map((r) => {
        const before = m.reactions.find((x) => x.emoji === r.emoji);
        // Past the ids it carries, only the count: keep what I knew about my own.
        const mine = (!!me && r.userIds.includes(me)) || (r.count > r.userIds.length && !!before?.mine);
        return { ...r, mine };
      });
    }
    return next;
  });
}

/** A reply: into its thread (if loaded), its root's count up, and my Threads view told. */
function addReply(qc: QueryClient, m: ChatMessageView, root: ChatRootUpdate | undefined, me: string | undefined): void {
  const rootId = m.parentId!;
  const tkey = ["chat", "thread", rootId];
  const thread = qc.getQueryData<ChatThreadPage>(tkey);
  if (thread && !thread.replies.some((r) => r.id === m.id)) {
    // Replying follows the thread (the server did the same).
    qc.setQueryData<ChatThreadPage>(tkey, { ...thread, following: thread.following || m.mine, replies: [...thread.replies, m].sort((a, b) => a.seq - b.seq) });
  }
  const first = !counted.has(m.id);
  counted.add(m.id);
  updateMessage(qc, m.channelId, rootId, (r) => ({
    ...r,
    replyCount: root ? root.replyCount : first ? r.replyCount + 1 : r.replyCount,
    lastReplyAt: root?.lastReplyAt ?? m.createdAt,
  }));
  if (!first) return;
  const threads = qc.getQueryData<ThreadsData>(["chat", "threads"]);
  const follows = m.mine || (!!me && !!root?.followers.includes(me));
  if (!threads || !follows) return;
  const at = threads.threads.findIndex((t) => t.root.id === rootId);
  if (at < 0) return void qc.invalidateQueries({ queryKey: ["chat", "threads"] });
  const t = threads.threads[at]!;
  const counts = !m.mine && openThread !== rootId;
  const next: ChatThreadView = { ...t, unread: counts ? Math.min(99, t.unread + 1) : t.unread, latest: [...t.latest, m].slice(-2) };
  const rest = threads.threads.filter((_, i) => i !== at);
  qc.setQueryData<ThreadsData>(["chat", "threads"], {
    threads: [next, ...rest],
    unreadThreads: threads.unreadThreads + (counts && t.unread === 0 ? 1 : 0),
  });
}

/** Ask a loaded conversation for what it missed. Too much missed: reload its newest page. */
export async function catchUpChannel(qc: QueryClient, channelId: string, from?: number): Promise<void> {
  const key = ["chat", "messages", channelId];
  const data = qc.getQueryData<Pages>(key);
  const top = from ?? Math.max(seen.get(channelId) ?? 0, data?.pages[0]?.messages.reduce((n, x) => Math.max(n, x.seq), 0) ?? 0);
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
  // Open threads and the Threads view reload: edits and reactions don't carry numbers to catch up by.
  void qc.invalidateQueries({ queryKey: ["chat", "thread"] });
  void qc.invalidateQueries({ queryKey: ["chat", "threads"] });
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
