/**
 * Chat threads, reactions and editing (docs/adr/0061). Builds on chat/service.ts.
 *
 * - A thread is a channel message plus its replies (one level). Replies take the channel's next
 *   message number like any message, so they go live and catch up the same way, but they stay out
 *   of the channel's own list, its preview and its unread count.
 * - People who started a thread, replied in it or were mentioned in it follow it: replies alert
 *   them once until they open it, and it is in their Threads view.
 * - Reactions are one of a fixed set (CHAT_REACTIONS). A change goes live as a patch to the message.
 */
import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import {
  CHAT_REACTION_IDS,
  isSnoozed,
  type ChatMentionView,
  type ChatMessagePatch,
  type ChatReaction,
  type ChatThreadPage,
  type ChatThreadView,
} from "@scribe-ops/shared";
import { db, schema, type DB } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { emitChat } from "../live/hub";
import { notify } from "../notifications/notify";
import type { ChannelRow } from "./service";

const msg = schema.chatMessages;
const reacts = schema.chatReactions;
const follows = schema.chatThreadFollows;
const reads = schema.chatReads;
const ch = schema.chatChannels;

type MessageRow = typeof msg.$inferSelect;

// ---- Reactions --------------------------------------------------------------------------

/** Reactions on these messages, grouped by emoji in the order they were first used. */
export async function reactionsOf(d: DB, ids: string[], viewerId: string | null): Promise<Map<string, ChatReaction[]>> {
  const out = new Map<string, ChatReaction[]>();
  if (!ids.length) return out;
  const rows: { messageId: string; userId: string; emoji: string; name: string }[] = [];
  for (let i = 0; i < ids.length; i += 80) {
    rows.push(
      ...(await d
        .select({ messageId: reacts.messageId, userId: reacts.userId, emoji: reacts.emoji, name: schema.users.name })
        .from(reacts)
        .innerJoin(schema.users, eq(schema.users.id, reacts.userId))
        .where(inArray(reacts.messageId, ids.slice(i, i + 80)))
        .orderBy(asc(reacts.createdAt), asc(reacts.userId))),
    );
  }
  for (const r of rows) {
    const list = out.get(r.messageId) ?? [];
    let one = list.find((x) => x.emoji === r.emoji);
    if (!one) {
      one = { emoji: r.emoji, count: 0, userIds: [], names: [], mine: false };
      list.push(one);
      out.set(r.messageId, list);
    }
    one.count++;
    if (one.userIds.length < CHAT_REACTION_IDS) one.userIds.push(r.userId);
    if (one.names.length < 10) one.names.push(r.name);
    if (r.userId === viewerId) one.mine = true;
  }
  return out;
}

/** Adds or takes away my reaction. Returns false when the message already has too many different ones. */
export async function setReaction(d: DB, messageId: string, userId: string, emoji: string, on: boolean, maxKinds: number): Promise<boolean> {
  if (!on) {
    await d.delete(reacts).where(and(eq(reacts.messageId, messageId), eq(reacts.userId, userId), eq(reacts.emoji, emoji)));
    return true;
  }
  const kinds = await d.selectDistinct({ emoji: reacts.emoji }).from(reacts).where(eq(reacts.messageId, messageId));
  if (kinds.length >= maxKinds && !kinds.some((k) => k.emoji === emoji)) return false;
  await d.insert(reacts).values({ messageId, userId, emoji }).onConflictDoNothing();
  return true;
}

/** The live patch for a message's reactions, without `mine` (each screen works that out). */
export async function reactionPatch(d: DB, messageId: string): Promise<ChatMessagePatch> {
  const list = (await reactionsOf(d, [messageId], null)).get(messageId) ?? [];
  return { reactions: list.map(({ mine: _mine, ...r }) => r) };
}

// ---- Threads ----------------------------------------------------------------------------

/** Follows a thread for these people. `readTo` marks it read up to there for them (the replier). */
export async function follow(d: DB, rootId: string, channelId: string, userIds: string[], readTo?: number): Promise<void> {
  for (const userId of new Set(userIds)) {
    await d
      .insert(follows)
      .values({ rootId, userId, channelId, following: true, lastReadSeq: readTo ?? 0 })
      .onConflictDoUpdate({
        target: [follows.rootId, follows.userId],
        set: readTo === undefined ? { following: true } : { following: true, lastReadSeq: sql`max(${follows.lastReadSeq}, ${readTo})`, alertPending: false },
      });
  }
}

/** A reply was saved: the root's counts go up, the replier (and the root's author) follow it. */
export async function afterReply(d: DB, root: MessageRow, reply: MessageRow): Promise<{ replyCount: number; lastReplyAt: string; followers: string[] }> {
  const [r] = await d
    .update(msg)
    .set({ replyCount: sql`${msg.replyCount} + 1`, lastReplyAt: reply.createdAt })
    .where(eq(msg.id, root.id))
    .returning({ replyCount: msg.replyCount });
  if (root.authorUserId) {
    await d.insert(follows).values({ rootId: root.id, userId: root.authorUserId, channelId: root.channelId }).onConflictDoNothing();
  }
  if (reply.authorUserId) await follow(d, root.id, root.channelId, [reply.authorUserId], reply.seq ?? 0);
  const followers = (await d.select({ id: follows.userId }).from(follows).where(and(eq(follows.rootId, root.id), eq(follows.following, true))).limit(50)).map((f) => f.id);
  return { replyCount: r?.replyCount ?? root.replyCount + 1, lastReplyAt: reply.createdAt, followers };
}

/**
 * A reply alerts the thread's followers (not its author, not people who snoozed the chat), once
 * until they open the thread.
 */
export async function alertThread(env: Bindings, orgId: string, channel: ChannelRow, channelName: string, root: MessageRow, author: { userId: string | null; name: string }, text: string): Promise<void> {
  if (!author.userId) return;
  const d = db(env.DB);
  const people = await d
    .select({ userId: follows.userId, pending: follows.alertPending })
    .from(follows)
    .where(and(eq(follows.rootId, root.id), eq(follows.following, true), sql`${follows.userId} <> ${author.userId}`));
  if (!people.length) return;
  const ids = people.filter((p) => !p.pending).map((p) => p.userId);
  if (!ids.length) return;
  const snoozed = await d.select().from(reads).where(and(eq(reads.channelId, channel.id), inArray(reads.userId, ids.slice(0, 90))));
  const now = new Date();
  const quiet = new Set(snoozed.filter((r) => isSnoozed(r, now)).map((r) => r.userId));
  const to = ids.filter((id) => !quiet.has(id));
  if (!to.length) return;
  await notify(env, {
    orgId,
    to: { userIds: to },
    kind: "chat_message",
    title: channel.kind === "direct" ? `New reply from ${author.name}` : `New reply in a thread in ${channelName}`,
    body: `${author.name}: ${text}`,
    link: threadLink(channel.id, root.id),
  });
  await d.update(follows).set({ alertPending: true }).where(and(eq(follows.rootId, root.id), inArray(follows.userId, to)));
}

export const threadLink = (channelId: string, rootId: string) => `/chat/${channelId}?thread=${rootId}`;

/** Replies in a thread, oldest first (the first 300). */
export async function threadReplies(d: DB, orgId: string, rootId: string): Promise<MessageRow[]> {
  return d
    .select()
    .from(msg)
    .where(and(eq(msg.parentId, rootId), eq(msg.orgId, orgId)))
    .orderBy(asc(msg.seq))
    .limit(300);
}

export async function threadState(d: DB, rootId: string, userId: string): Promise<{ following: boolean; lastReadSeq: number }> {
  const f = await d.select().from(follows).where(and(eq(follows.rootId, rootId), eq(follows.userId, userId))).get();
  return { following: !!f?.following, lastReadSeq: f?.lastReadSeq ?? 0 };
}

/** I've read a thread up to a message number (default: its newest reply). */
export async function markThreadRead(d: DB, root: MessageRow, userId: string, seq?: number): Promise<void> {
  const upTo = seq ?? (await d.select({ n: sql<number>`coalesce(max(${msg.seq}), 0)` }).from(msg).where(eq(msg.parentId, root.id)).get())?.n ?? 0;
  await d
    .update(follows)
    .set({ lastReadSeq: sql`max(${follows.lastReadSeq}, ${upTo})`, alertPending: false })
    .where(and(eq(follows.rootId, root.id), eq(follows.userId, userId)));
  // The bell's alert for this thread is read too.
  const n = schema.notifications;
  await d
    .update(n)
    .set({ readAt: new Date().toISOString() })
    .where(and(eq(n.userId, userId), eq(n.kind, "chat_message"), eq(n.link, threadLink(root.channelId, root.id)), isNull(n.readAt)));
}

/** The threads I follow in channels I can still read, newest reply first, with unread counts. */
export async function followedThreads(
  d: DB,
  u: SessionUser,
  readable: Map<string, { name: string; kind: ChatThreadView["channelKind"] }>,
  views: (rows: MessageRow[]) => Promise<ChatThreadView["root"][]>,
): Promise<{ threads: ChatThreadView[]; unreadThreads: number }> {
  const mine = await d
    .select({ root: msg, lastReadSeq: follows.lastReadSeq })
    .from(follows)
    .innerJoin(msg, eq(msg.id, follows.rootId))
    .where(and(eq(follows.userId, u.userId), eq(follows.following, true), eq(msg.orgId, u.orgId), gt(msg.replyCount, 0)))
    .orderBy(desc(msg.lastReplyAt))
    .limit(60);
  const ok = mine.filter((r) => readable.has(r.root.channelId)).slice(0, 30);
  if (!ok.length) return { threads: [], unreadThreads: 0 };
  const unread = await Promise.all(
    ok.map(async (r) => {
      const x = await d.get<{ n: number }>(
        sql`SELECT count(*) AS n FROM (SELECT 1 FROM chat_messages WHERE parent_id = ${r.root.id} AND seq > ${r.lastReadSeq} AND removed_at IS NULL AND (author_user_id IS NULL OR author_user_id <> ${u.userId}) LIMIT 100)`,
      );
      return Math.min(99, Number(x?.n ?? 0));
    }),
  );
  // The two newest replies of each, for the preview.
  const latestRows = (
    await Promise.all(
      ok.map((r) => d.select().from(msg).where(eq(msg.parentId, r.root.id)).orderBy(desc(msg.seq)).limit(2)),
    )
  ).map((rows) => rows.reverse());
  const all = await views([...ok.map((r) => r.root), ...latestRows.flat()]);
  const byId = new Map(all.map((v) => [v.id, v]));
  const threads = ok.map((r, i): ChatThreadView => {
    const c = readable.get(r.root.channelId)!;
    return {
      root: byId.get(r.root.id)!,
      channelId: r.root.channelId,
      channelName: c.name,
      channelKind: c.kind,
      unread: unread[i] ?? 0,
      latest: latestRows[i]!.map((x) => byId.get(x.id)!).filter(Boolean),
    };
  });
  return { threads, unreadThreads: unread.filter((n) => n > 0).length };
}

/** Chat messages that @mentioned me, newest first, in channels I can still read. */
export async function chatMentions(d: DB, u: SessionUser, readable: Map<string, { name: string; kind: ChatMentionView["channelKind"] }>): Promise<ChatMentionView[]> {
  const m = schema.mentions;
  const rows = await d
    .select({ id: m.id, at: m.createdAt, byName: m.byName, channelId: m.entityId, sourceId: m.sourceId, body: msg.body, parentId: msg.parentId, removedAt: msg.removedAt })
    .from(m)
    .leftJoin(msg, eq(msg.id, m.sourceId))
    .where(and(eq(m.userId, u.userId), eq(m.orgId, u.orgId), eq(m.where, "chat")))
    .orderBy(desc(m.createdAt))
    .limit(80);
  return rows
    .filter((r) => readable.has(r.channelId))
    .slice(0, 50)
    .map((r) => {
      const c = readable.get(r.channelId)!;
      return {
        id: r.id,
        at: r.at,
        byName: r.byName,
        channelId: r.channelId,
        channelName: c.name,
        channelKind: c.kind,
        threadId: r.parentId ?? null,
        excerpt: r.removedAt || r.body === null ? null : r.body.replace(/\s+/g, " ").slice(0, 200),
      };
    });
}

/** A changed message, to the channel's readers (a direct message: its two people). */
export async function emitPatch(env: Bindings, orgId: string, channel: ChannelRow, messageId: string, p: ChatMessagePatch): Promise<void> {
  const users =
    channel.kind === "direct"
      ? (await db(env.DB).select({ id: schema.chatMembers.userId }).from(schema.chatMembers).where(eq(schema.chatMembers.channelId, channel.id))).map((r) => r.id)
      : undefined;
  await emitChat(env, orgId, channel.id, { t: "chat.upd", ch: channel.id, id: messageId, p }, users);
}

/** The channel's preview follows an edit or removal of its newest message. */
export async function refreshPreview(d: DB, channel: ChannelRow, m: MessageRow, preview: string): Promise<void> {
  if (m.parentId) return;
  await d.update(ch).set({ lastMessagePreview: preview }).where(and(eq(ch.id, channel.id), eq(ch.lastMessageAt, m.createdAt)));
}
