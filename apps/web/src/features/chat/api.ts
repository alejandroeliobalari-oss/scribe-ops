/**
 * Chat (docs/adr/0024): queries and mutations. Scribes call /api/portal/chat, managers
 * /api/chat; both are the same routes. Keys start with "chat", and lib/live.ts refetches
 * only the channel a live event names (plus the list), not every chat query.
 */
import { type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ChatChannelInput,
  ChatChannelView,
  ChatMentionView,
  ChatMessagesPage,
  ChatMessageView,
  ChatReaction,
  ChatThreadPage,
  ChatThreadView,
  ChatPerson,
  ChatSavedItem,
  ChatSentPage,
  ChatShareableShift,
  ChatSnooze,
} from "@scribe-ops/shared";
import { useEffect } from "react";
import { api, del, get, patch, post } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { setChatBase, updateMessage } from "@/lib/chat-live";
import { queueSend } from "./outbox";

export function useChatBase(): string {
  const base = useMe().role === "scribe" ? "/api/portal/chat" : "/api/chat";
  setChatBase(base);
  return base;
}

/** The channel ids my live socket was last told about (docs/adr/0060). */
let synced: string | null = null;

export const chatKeys = {
  channels: ["chat", "channels"] as const,
  messages: (id: string) => ["chat", "messages", id] as const,
  pinned: (id: string) => ["chat", "pinned", id] as const,
  thread: (rootId: string) => ["chat", "thread", rootId] as const,
  threads: ["chat", "threads"] as const,
  mentions: ["chat", "mentions"] as const,
  saved: ["chat", "saved"] as const,
  sent: ["chat", "sent"] as const,
};

/** A thread: its first message and every reply (docs/adr/0061). */
export function useThread(rootId: string | null) {
  const base = useChatBase();
  return useQuery({ queryKey: chatKeys.thread(rootId ?? "-"), queryFn: () => get<ChatThreadPage>(`${base}/messages/${rootId}/thread`), enabled: !!rootId });
}

/** Threads I follow, with how many have new replies. Kept current by the live socket. */
export function useThreads(enabled = true) {
  const base = useChatBase();
  return useQuery({ queryKey: chatKeys.threads, queryFn: () => get<{ threads: ChatThreadView[]; unreadThreads: number }>(`${base}/threads`), enabled, staleTime: 60_000 });
}

export function useMentions(enabled = true) {
  const base = useChatBase();
  return useQuery({ queryKey: chatKeys.mentions, queryFn: () => get<ChatMentionView[]>(`${base}/mentions`), enabled, staleTime: 30_000 });
}

/** My reaction, toggled on the screen at once (the server's answer, or a live patch, settles it). */
function toggled(list: ChatReaction[], emoji: string, on: boolean, me: string, myName: string): ChatReaction[] {
  const at = list.findIndex((r) => r.emoji === emoji);
  if (on) {
    if (at >= 0 && list[at]!.mine) return list;
    if (at < 0) return [...list, { emoji, count: 1, userIds: [me], names: [myName], mine: true }];
    const r = list[at]!;
    return list.map((x, i) => (i === at ? { ...r, count: r.count + 1, userIds: [...r.userIds, me], names: [...r.names, myName], mine: true } : x));
  }
  if (at < 0 || !list[at]!.mine) return list;
  const r = list[at]!;
  if (r.count <= 1) return list.filter((_, i) => i !== at);
  return list.map((x, i) => (i === at ? { ...r, count: r.count - 1, userIds: r.userIds.filter((u) => u !== me), names: r.names.filter((n) => n !== myName), mine: false } : x));
}

/** Messages I saved for later (docs/adr/0063). */
export function useSaved(enabled = true) {
  const base = useChatBase();
  return useQuery({ queryKey: chatKeys.saved, queryFn: () => get<ChatSavedItem[]>(`${base}/saved`), enabled, staleTime: 30_000 });
}

/** Messages I sent, newest first (docs/adr/0063). */
export function useSent(enabled = true) {
  const base = useChatBase();
  return useInfiniteQuery({
    queryKey: chatKeys.sent,
    queryFn: ({ pageParam }) => get<ChatSentPage>(`${base}/sent${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "" as string,
    getNextPageParam: (last) => last.before ?? undefined,
    enabled,
  });
}

export function useChannels(enabled = true) {
  const base = useChatBase();
  const q = useQuery({ queryKey: chatKeys.channels, queryFn: () => get<ChatChannelView[]>(`${base}/channels`), enabled, staleTime: 15_000 });
  // My list changed (a new direct message, a channel made or archived): the live socket is told
  // again which channels to send me. The first list matches what it worked out on connecting.
  const ids = q.data?.map((c) => c.id).sort().join(",");
  useEffect(() => {
    if (ids === undefined) return;
    if (synced !== null && synced !== ids) void post(`${base}/live-sync`).catch(() => undefined);
    synced = ids;
  }, [ids, base]);
  return q;
}

/** Unread across all channels, for the Chat tab's badge. Muted channels don't count. */
export function useChatUnread(enabled: boolean): number {
  const q = useChannels(enabled);
  return (q.data ?? []).reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);
}

export function useMessages(channelId: string) {
  const base = useChatBase();
  return useInfiniteQuery({
    queryKey: chatKeys.messages(channelId),
    queryFn: ({ pageParam }) => get<ChatMessagesPage>(`${base}/channels/${channelId}/messages${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "" as string,
    getNextPageParam: (last) => last.before ?? undefined,
    // A refetch after a live event only needs the newest page; older pages stay as loaded.
    maxPages: 6,
  });
}

/** Oldest first, across the loaded pages. */
export function flatMessages(data: ReturnType<typeof useMessages>["data"]): ChatMessageView[] {
  if (!data) return [];
  return [...data.pages].reverse().flatMap((p) => p.messages);
}

export function usePinned(channelId: string, enabled: boolean) {
  const base = useChatBase();
  return useQuery({ queryKey: chatKeys.pinned(channelId), queryFn: () => get<ChatMessageView[]>(`${base}/channels/${channelId}/pinned`), enabled });
}

export function useShareable(channelId: string, enabled: boolean) {
  const base = useChatBase();
  return useQuery({ queryKey: ["chat", "shareable", channelId], queryFn: () => get<ChatShareableShift[]>(`${base}/channels/${channelId}/shareable`), enabled });
}

export function usePeople(q: string, enabled: boolean) {
  const base = useChatBase();
  return useQuery({ queryKey: ["chat", "people", q], queryFn: () => get<ChatPerson[]>(`${base}/people?q=${encodeURIComponent(q)}`), enabled, staleTime: 60_000 });
}

/** Everyone who can be @mentioned in this chat, Scribes included (inbox #53). */
export function useChatMentionable(channelId: string, enabled: boolean) {
  const base = useChatBase();
  return useQuery({
    queryKey: ["chat", "mentionable", channelId],
    queryFn: () => get<{ userId: string; name: string }[]>(`${base}/channels/${channelId}/mentionable`),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useChatActions(channelId?: string) {
  const base = useChatBase();
  const me = useMe();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ["chat"] });
  return {
    /**
     * Instant send (docs/adr/0060): shows at once as "Sending", goes out through the outbox, and
     * is swapped for the server's copy. Rejects only when the server refuses it.
     */
    send: useMutation({
      mutationFn: (v: { body?: string; shiftId?: string; parentId?: string }) => queueSend(qc, base, { userId: me.userId, channelId: channelId!, ...v }),
    }),
    /** React to a message (docs/adr/0061): shows at once. */
    react: useMutation({
      mutationFn: (v: { message: ChatMessageView; emoji: string; on: boolean }) => post(`${base}/messages/${v.message.id}/react`, { emoji: v.emoji, on: v.on }),
      onMutate: (v) => updateMessage(qc, v.message.channelId, v.message.id, (m) => ({ ...m, reactions: toggled(m.reactions, v.emoji, v.on, me.userId, me.name) })),
      onError: (_e, v) => void qc.invalidateQueries({ queryKey: v.message.parentId ? chatKeys.thread(v.message.parentId) : chatKeys.messages(v.message.channelId) }),
    }),
    /** Change my own words; shows at once, marked edited. */
    edit: useMutation({
      mutationFn: (v: { message: ChatMessageView; body: string }) => patch<{ ok: true; editedAt?: string }>(`${base}/messages/${v.message.id}`, { body: v.body }),
      onMutate: (v) => {
        const before = { body: v.message.body, editedAt: v.message.editedAt };
        updateMessage(qc, v.message.channelId, v.message.id, (m) => ({ ...m, body: v.body, editedAt: m.editedAt ?? new Date().toISOString() }));
        return before;
      },
      onError: (_e, v, before) => before && updateMessage(qc, v.message.channelId, v.message.id, (m) => ({ ...m, ...before })),
    }),
    /** Mark a thread read up to a reply number (default: all of it). */
    readThread: useMutation({
      mutationFn: (v: { rootId: string; seq?: number }) => post(`${base}/messages/${v.rootId}/thread/read`, v.seq === undefined ? {} : { seq: v.seq }),
      onMutate: (v) => {
        qc.setQueryData<{ threads: ChatThreadView[]; unreadThreads: number }>(chatKeys.threads, (d) => {
          if (!d) return d;
          const was = d.threads.find((t) => t.root.id === v.rootId)?.unread ?? 0;
          return { threads: d.threads.map((t) => (t.root.id === v.rootId ? { ...t, unread: 0 } : t)), unreadThreads: Math.max(0, d.unreadThreads - (was > 0 ? 1 : 0)) };
        });
      },
    }),
    follow: useMutation({
      mutationFn: (v: { rootId: string; following: boolean }) => api(`${base}/messages/${v.rootId}/thread/follow`, { method: "PUT", body: JSON.stringify({ following: v.following }) }),
      onMutate: (v) => qc.setQueryData<ChatThreadPage>(chatKeys.thread(v.rootId), (t) => (t ? { ...t, following: v.following } : t)),
      onSuccess: () => qc.invalidateQueries({ queryKey: chatKeys.threads }),
    }),
    read: useMutation({
      mutationFn: (v: { id: string; seq?: number }) => post(`${base}/channels/${v.id}/read`, v.seq === undefined ? {} : { seq: v.seq }),
      onMutate: (v) => {
        // The badge goes at once.
        qc.setQueryData<ChatChannelView[]>(chatKeys.channels, (list) =>
          list?.map((c) => (c.id === v.id ? { ...c, unread: 0, lastReadSeq: Math.max(c.lastReadSeq, v.seq ?? c.lastSeq) } : c)),
        );
      },
    }),
    /** Mark as unread from this message on. */
    unread: useMutation({
      mutationFn: (v: { id: string; seq: number }) => post(`${base}/channels/${v.id}/unread`, { seq: v.seq }),
      onSuccess: () => qc.invalidateQueries({ queryKey: chatKeys.channels }),
    }),
    /** Snooze a chat's alerts (inbox #53): { snooze?, mentions? }. */
    mute: useMutation({
      mutationFn: (v: { id: string; snooze?: ChatSnooze; mentions?: boolean }) =>
        api(`${base}/channels/${v.id}/mute`, { method: "PUT", body: JSON.stringify({ snooze: v.snooze, mentions: v.mentions }) }),
      onSuccess: refresh,
    }),
    /** Snooze every chat at once (inbox #53). */
    snoozeAll: useMutation({
      mutationFn: (snooze: "1h" | "8h" | "24h" | "off") => api(`${base}/snooze-all`, { method: "PUT", body: JSON.stringify({ snooze }) }),
      onSuccess: refresh,
    }),
    /** Save for later, or let go (docs/adr/0063). Shows at once on the message. */
    save: useMutation({
      mutationFn: (v: { id: string; channelId: string; saved: boolean }) => api(`${base}/messages/${v.id}/save`, { method: "PUT", body: JSON.stringify({ saved: v.saved }) }),
      onMutate: (v) => {
        const mark = (m: ChatMessageView) => (m.id === v.id ? { ...m, saved: v.saved } : m);
        qc.setQueryData<InfiniteData<ChatMessagesPage, string>>(chatKeys.messages(v.channelId), (d) => d && { ...d, pages: d.pages.map((p) => ({ ...p, messages: p.messages.map(mark) })) });
        qc.setQueryData<ChatSavedItem[]>(chatKeys.saved, (list) => (v.saved ? list : list?.filter((s) => s.message.id !== v.id)));
      },
      onSettled: () => qc.invalidateQueries({ queryKey: chatKeys.saved }),
    }),
    pin: useMutation({
      mutationFn: (v: { id: string; pinned: boolean }) => api(`${base}/messages/${v.id}/pin`, { method: "PUT", body: JSON.stringify({ pinned: v.pinned }) }),
      onSuccess: refresh,
    }),
    /** Remove a message: the placeholder shows at once. */
    remove: useMutation({
      mutationFn: (m: ChatMessageView) => del(`${base}/messages/${m.id}`),
      onMutate: (m) => updateMessage(qc, m.channelId, m.id, (x) => ({ ...x, body: null, shift: null, pinnedAt: null, reactions: [], editedAt: null, removedBy: x.mine ? "author" : "manager" })),
      onSettled: refresh,
    }),
    direct: useMutation({ mutationFn: (userId: string) => post<{ id: string }>(`${base}/direct`, { userId }), onSuccess: refresh }),
    createChannel: useMutation({ mutationFn: (v: ChatChannelInput) => post<{ id: string }>(`${base}/channels`, v), onSuccess: refresh }),
    editChannel: useMutation({ mutationFn: (v: ChatChannelInput & { id: string }) => patch(`${base}/channels/${v.id}`, v), onSuccess: refresh }),
    archiveChannel: useMutation({ mutationFn: (id: string) => del(`${base}/channels/${id}`), onSuccess: refresh }),
  };
}
