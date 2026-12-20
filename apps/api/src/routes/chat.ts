/**
 * Chat (docs/adr/0024). JSON only, so the future phone apps use it as is. The same routes are
 * mounted at /api/portal/chat (scribe portal) and /api/chat (admin app), behind the "chat" flag:
 *   GET    /channels                     channels I can see, with unread counts
 *   POST   /channels                     managers: make a topic channel { name, description?, managersOnly, clientId? }
 *   PATCH  /channels/:id                 managers: rename or change a topic channel
 *   DELETE /channels/:id                 managers: archive a topic channel
 *   GET    /channels/:id/messages        ?before= for older; oldest first
 *   POST   /channels/:id/messages        { body?, shiftId?, sendKey?, parentId? } (parentId: reply in that thread)
 *   GET    /channels/:id/messages?after= newer than a message number, for catching up (docs/adr/0060)
 *   POST   /channels/:id/read            { seq? } I've read up to there (default: the newest)
 *   POST   /channels/:id/unread          { seq } mark unread from that message on
 *   POST   /live-sync                    my channel list changed: tell my live socket
 *   PUT    /channels/:id/mute            { snooze: 1h|8h|24h|always|off, mentions? } (or the older { muted })
 *   GET    /channels/:id/mentionable     who can be @mentioned here (everyone reading it)
 *   PUT    /snooze-all                   { snooze: 1h|8h|24h|off } every chat I can see ("Always" ones stay)
 *   GET    /channels/:id/pinned          pinned messages
 *   GET    /channels/:id/shareable       shifts I may post as a card here
 *   PUT    /messages/:id/pin             managers who look after the channel: { pinned }
 *   DELETE /messages/:id                 remove my message, or (managers) anyone's in channels they look after
 *   PATCH  /messages/:id                 my own message: { body } (shows "edited", docs/adr/0061)
 *   POST   /messages/:id/react           { emoji, on } add or take away my reaction
 *   GET    /messages/:id/thread          a thread: its first message and replies
 *   POST   /messages/:id/thread/read     { seq? } I've read the thread up to there
 *   PUT    /messages/:id/thread/follow   { following }
 *   GET    /threads                      threads I follow, newest reply first, with unread counts
 *   GET    /mentions                     chat messages that @mentioned me
 *   GET    /search?q=                    messages in chats I can open: words, "phrases", in:#chat, from:@person (docs/adr/0062)
 *   GET    /people?q=                    who I can message directly
 *   POST   /direct                       { userId } -> the direct channel with them
 *   GET    /drafts                       my half-written messages, for my other devices (docs/adr/0063)
 *   PUT    /channels/:id/draft           { body } save my draft here; empty removes it
 *   GET    /saved                        messages I saved for later
 *   PUT    /messages/:id/save            { saved }
 *   GET    /sent?before=                 messages I sent, newest first
 *
 * Every text is checked for patient information (docs/adr/0004). Channels a user can't see
 * answer 404, like everywhere else in Roster.
 */
import { Hono, type Context } from "hono";
import { and, eq } from "drizzle-orm";
import {
  ChatChannelInput,
  ChatDirectInput,
  ChatEditInput,
  ChatFollowInput,
  ChatDraftInput,
  ChatSaveInput,
  ChatMessageInput,
  ChatReactInput,
  CHAT_REACTIONS_PER_MESSAGE,
  chatPreview,
  ChatMuteInput,
  ChatPinInput,
  ChatReadInput,
  ChatUnreadInput,
  ChatSnoozeAllInput,
  isManager,
  snoozeFields,
  type ChatMessagesPage,
  type ChatThreadPage,
} from "@scribe-ops/shared";
import { requireUser } from "../auth/session";
import { providerScope } from "../auth/scope";
import { db, newId, nowIso, schema } from "../db/client";
import { emitChat, emitLive, syncLiveChannels } from "../live/hub";
import { requireFlag } from "../ops/flags";
import { setActivity } from "../activity/middleware";
import { assertNoPatientInfo } from "../notifications/guard";
import { recordMentions } from "../manager-ai/mentions";
import type { AppEnv } from "../env";
import { searchChat } from "../chat/search";
import { clientScopeOf } from "../clients/wall";
import {
  channelFor,
  chatMentionables,
  directChannel,
  listChannels,
  liveChannelIds,
  markRead,
  markUnread,
  messagesAfter,
  messagesPage,
  messageViews,
  people,
  pinnedMessages,
  postMessage,
  readableNames,
  shareableShifts,
} from "../chat/service";
import { chatMentions, emitPatch, follow, followedThreads, markThreadRead, reactionPatch, refreshPreview, setReaction, threadLink, threadReplies, threadState } from "../chat/threads";
import { clearDraft, listDrafts, listSaved, listSent, saveDraft, setSaved } from "../chat/personal";

type C = Context<AppEnv>;
const ch = schema.chatChannels;
const msg = schema.chatMessages;
const notFound = (c: C) => c.json({ error: "not_found" }, 404);
const forbidden = (c: C) => c.json({ error: "forbidden" }, 403);
/** A channel made, renamed or archived: told to everyone (no words in it), so each list refetches. */
const live = (c: C, channelId: string, op: "create" | "update" | "delete" = "update") =>
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "chat", id: channelId, op }));
/** A pin or a removal inside a channel: told to that channel's readers only (docs/adr/0060). */
const liveIn = (c: C, channelId: string) => c.executionCtx.waitUntil(emitChat(c.env, c.var.user.orgId, channelId, { t: "chat.ch", ch: channelId }));

/**
 * A topic channel's Client (docs/adr/0035): null = everyone. A manager limited to some Clients
 * must keep it to one of theirs; false = not a Client they can use.
 */
async function topicClient(c: C, clientId: string | null | undefined): Promise<string | null | false> {
  const u = c.var.user;
  const d = db(c.env.DB);
  const scope = await clientScopeOf(d, u);
  if (!clientId) return scope === "all" ? null : scope.length === 1 ? scope[0]! : false;
  const row = await d.select({ id: schema.clients.id }).from(schema.clients).where(and(eq(schema.clients.id, clientId), eq(schema.clients.orgId, u.orgId))).get();
  if (!row || (scope !== "all" && !scope.includes(row.id))) return false;
  return row.id;
}

export const chatRoutes = new Hono<AppEnv>()
  .use("*", requireUser(), requireFlag("chat"))
  .get("/channels", async (c) => c.json(await listChannels(db(c.env.DB), c.var.user)))
  .post("/channels", async (c) => {
    const u = c.var.user;
    if (!isManager(u.role) || u.viewAsBy) return forbidden(c);
    const input = ChatChannelInput.parse(await c.req.json());
    const clientId = await topicClient(c, input.clientId);
    if (clientId === false) return notFound(c);
    const row = {
      id: newId("chc"),
      orgId: u.orgId,
      kind: "topic" as const,
      name: input.name,
      description: input.description ?? null,
      managersOnly: input.managersOnly,
      clientId,
      createdBy: u.userId,
    };
    await db(c.env.DB).insert(ch).values(row);
    setActivity(c, { entityType: "message", entityId: row.id, summary: `Made the chat channel ${input.name}` });
    live(c, row.id, "create");
    return c.json(row, 201);
  })
  .patch("/channels/:id", async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const found = await channelFor(d, u, c.req.param("id"));
    if (!found) return notFound(c);
    if (found.channel.kind !== "topic" || !found.access.moderate) return forbidden(c);
    const input = ChatChannelInput.parse(await c.req.json());
    const clientId = input.clientId === undefined ? found.channel.clientId : await topicClient(c, input.clientId);
    if (clientId === false) return notFound(c);
    await d.update(ch).set({ name: input.name, description: input.description ?? null, managersOnly: input.managersOnly, clientId }).where(eq(ch.id, found.channel.id));
    setActivity(c, { entityType: "message", summary: `Changed the chat channel ${input.name}` });
    live(c, found.channel.id);
    return c.json({ ok: true });
  })
  .delete("/channels/:id", async (c) => {
    const d = db(c.env.DB);
    const found = await channelFor(d, c.var.user, c.req.param("id"));
    if (!found) return notFound(c);
    if (found.channel.kind !== "topic" || !found.access.moderate) return forbidden(c);
    await d.update(ch).set({ archivedAt: nowIso() }).where(eq(ch.id, found.channel.id));
    setActivity(c, { entityType: "message", summary: `Archived the chat channel ${found.channel.name}` });
    live(c, found.channel.id, "delete");
    return c.body(null, 204);
  })
  .get("/channels/:id/messages", async (c) => {
    const d = db(c.env.DB);
    const found = await channelFor(d, c.var.user, c.req.param("id"));
    if (!found) return notFound(c);
    const after = c.req.query("after");
    if (after !== undefined) {
      const n = Number(after);
      if (!Number.isInteger(n) || n < 0) return c.json({ error: "bad_request" }, 400);
      return c.json((await messagesAfter(d, c.var.user, found.channel.id, n)) satisfies ChatMessagesPage);
    }
    const page: ChatMessagesPage = await messagesPage(d, c.var.user, found.channel.id, c.req.query("before") || null);
    return c.json(page);
  })
  .post("/channels/:id/messages", async (c) => {
    const u = c.var.user;
    if (u.viewAsBy) return forbidden(c);
    const d = db(c.env.DB);
    const found = await channelFor(d, u, c.req.param("id"));
    if (!found) return notFound(c);
    if (!found.access.post) return forbidden(c);
    const input = ChatMessageInput.parse(await c.req.json());
    assertNoPatientInfo(input.body);
    // A thread reply (docs/adr/0061): the first message must be in this channel, and threads are one level.
    const root = input.parentId ? await d.select().from(msg).where(and(eq(msg.id, input.parentId), eq(msg.channelId, found.channel.id), eq(msg.orgId, u.orgId))).get() : null;
    if (input.parentId && (!root || root.parentId)) return notFound(c);
    if (input.shiftId) {
      const ok = await shareableShifts(d, u, found.channel, isManager(u.role) ? await providerScope(c) : "all", input.shiftId);
      if (!ok.length) return c.json({ error: "shift_unavailable", message: "That shift can't be shared here any more." }, 409);
    }
    const author = { userId: u.userId, name: u.name, role: isManager(u.role) ? ("manager" as const) : ("scribe" as const) };
    const row = await postMessage(c.env, c.executionCtx, u.orgId, found.channel, author, { ...input, root });
    // Sent in the chat itself: the draft my other devices kept for this chat goes too (docs/adr/0063).
    if (!root) c.executionCtx.waitUntil(clearDraft(d, u.userId, found.channel.id).catch(() => undefined));
    // Mentions (COM5, docs/adr/0031; anyone reading the channel since inbox #53). A mention alerts
    // even while the chat is snoozed, unless that person turned "Still alert me" off.
    if (row && input.body?.includes("@")) {
      const channel = found.channel;
      const { people, quiet } = await chatMentionables(d, u.orgId, channel);
      c.executionCtx.waitUntil(
        recordMentions(c.env, {
          people,
          orgId: u.orgId,
          by: { userId: u.userId, name: u.name },
          where: "chat",
          entityId: channel.id,
          sourceId: row.id,
          text: input.body,
          link: root ? threadLink(channel.id, root.id) : `/chat/${channel.id}`,
          place: channel.kind === "direct" ? "a direct message" : `#${channel.name}`,
          canSee: async (ids) => new Set(ids.filter((id) => !quiet.has(id) && people.some((p) => p.userId === id))),
        }).then((ids) => (root && ids.length ? follow(d, root.id, channel.id, ids) : undefined)),
      );
    }
    const [view] = await messageViews(d, u, row ? [row] : []);
    return c.json(view, 201);
  })
  .post("/channels/:id/read", async (c) => {
    const u = c.var.user;
    if (u.viewAsBy) return c.json({ ok: true });
    const d = db(c.env.DB);
    const found = await channelFor(d, u, c.req.param("id"));
    if (!found) return notFound(c);
    const { seq } = ChatReadInput.parse(await c.req.json().catch(() => ({})));
    await markRead(d, found.channel.id, u.userId, nowIso(), seq);
    // The bell's chat alerts for this channel are read too.
    const n = schema.notifications;
    const cleared = await d
      .update(n)
      .set({ readAt: nowIso() })
      .where(and(eq(n.userId, u.userId), eq(n.kind, "chat_message"), eq(n.link, `/chat/${found.channel.id}`), eq(n.orgId, u.orgId)))
      .returning({ id: n.id });
    if (cleared.length) c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "notification", id: "chat_message", op: "update" }));
    return c.json({ ok: true });
  })
  .post("/channels/:id/unread", async (c) => {
    const u = c.var.user;
    if (u.viewAsBy) return c.json({ ok: true });
    const d = db(c.env.DB);
    const found = await channelFor(d, u, c.req.param("id"));
    if (!found) return notFound(c);
    const { seq } = ChatUnreadInput.parse(await c.req.json());
    await markUnread(d, found.channel.id, u.userId, seq);
    return c.json({ ok: true });
  })
  .post("/live-sync", async (c) => {
    const u = c.var.user;
    if (u.viewAsBy) return c.json({ ok: true });
    const ids = await liveChannelIds(db(c.env.DB), u);
    await syncLiveChannels(c.env, u.orgId, u.userId, ids);
    return c.json({ ok: true, channels: ids.length });
  })
  .put("/channels/:id/mute", async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const found = await channelFor(d, u, c.req.param("id"));
    if (!found) return notFound(c);
    const input = ChatMuteInput.parse(await c.req.json());
    const snooze = input.snooze ?? (input.muted === undefined ? undefined : input.muted ? "always" : "off");
    const set = {
      ...(snooze ? snoozeFields(snooze) : {}),
      ...(input.mentions === undefined ? {} : { mentionsThrough: input.mentions }),
    };
    await d
      .insert(schema.chatReads)
      .values({ channelId: found.channel.id, userId: u.userId, ...set })
      .onConflictDoUpdate({ target: [schema.chatReads.channelId, schema.chatReads.userId], set });
    return c.json({ ok: true });
  })
  .put("/snooze-all", async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const { snooze } = ChatSnoozeAllInput.parse(await c.req.json());
    const { snoozedUntil } = snoozeFields(snooze);
    const ids = (await listChannels(d, u)).filter((ch) => !(ch.muted && !ch.snoozedUntil)).map((ch) => ch.id);
    for (let i = 0; i < ids.length; i += 40) {
      await d
        .insert(schema.chatReads)
        .values(ids.slice(i, i + 40).map((channelId) => ({ channelId, userId: u.userId, snoozedUntil })))
        .onConflictDoUpdate({ target: [schema.chatReads.channelId, schema.chatReads.userId], set: { snoozedUntil } });
    }
    return c.json({ ok: true, channels: ids.length });
  })
  .get("/channels/:id/mentionable", async (c) => {
    const d = db(c.env.DB);
    const found = await channelFor(d, c.var.user, c.req.param("id"));
    if (!found) return notFound(c);
    const { people } = await chatMentionables(d, c.var.user.orgId, found.channel);
    return c.json(people.filter((p) => p.userId !== c.var.user.userId).map((p) => ({ userId: p.userId, name: p.name })));
  })
  .get("/channels/:id/pinned", async (c) => {
    const d = db(c.env.DB);
    const found = await channelFor(d, c.var.user, c.req.param("id"));
    if (!found) return notFound(c);
    return c.json(await pinnedMessages(d, c.var.user, found.channel.id));
  })
  .get("/channels/:id/shareable", async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const found = await channelFor(d, u, c.req.param("id"));
    if (!found) return notFound(c);
    if (!found.access.post) return c.json([]);
    return c.json(await shareableShifts(d, u, found.channel, isManager(u.role) ? await providerScope(c) : "all"));
  })
  .put("/messages/:id/pin", async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const m = await d.select().from(msg).where(and(eq(msg.id, c.req.param("id")), eq(msg.orgId, u.orgId))).get();
    if (!m) return notFound(c);
    const found = await channelFor(d, u, m.channelId);
    if (!found) return notFound(c);
    if (!found.access.moderate || u.viewAsBy || m.removedAt) return forbidden(c);
    const { pinned } = ChatPinInput.parse(await c.req.json());
    await d.update(msg).set(pinned ? { pinnedAt: nowIso(), pinnedBy: u.userId } : { pinnedAt: null, pinnedBy: null }).where(eq(msg.id, m.id));
    setActivity(c, { entityType: "message", entityId: m.id, summary: pinned ? `Pinned a message in ${found.channel.name}` : `Unpinned a message in ${found.channel.name}` });
    liveIn(c, m.channelId);
    return c.json({ ok: true });
  })
  .delete("/messages/:id", async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const m = await d.select().from(msg).where(and(eq(msg.id, c.req.param("id")), eq(msg.orgId, u.orgId))).get();
    if (!m) return notFound(c);
    const found = await channelFor(d, u, m.channelId);
    if (!found) return notFound(c);
    const own = m.authorUserId === u.userId;
    if ((!own && !found.access.moderate) || u.viewAsBy) return forbidden(c);
    if (m.removedAt) return c.body(null, 204);
    // The words are gone for good; the row stays so the conversation still reads right.
    await d
      .update(msg)
      .set({ body: null, shiftId: null, pinnedAt: null, pinnedBy: null, removedAt: nowIso(), removedBy: own ? "author" : "manager" })
      .where(eq(msg.id, m.id));
    await refreshPreview(d, found.channel, m, "Message removed");
    await d.delete(schema.chatReactions).where(eq(schema.chatReactions.messageId, m.id));
    setActivity(c, {
      entityType: "message",
      entityId: m.id,
      summary: own ? `Removed their own message in ${found.channel.name}` : `Removed ${m.authorName}'s message in ${found.channel.name}`,
    });
    // A pinned message or a shift card changes more than its own line: the channel refetches.
    if (m.pinnedAt || m.shiftId) liveIn(c, m.channelId);
    else c.executionCtx.waitUntil(emitPatch(c.env, u.orgId, found.channel, m.id, { body: null, editedAt: null, removedBy: own ? "author" : "manager", reactions: [] }));
    return c.body(null, 204);
  })
  .patch("/messages/:id", async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const m = await d.select().from(msg).where(and(eq(msg.id, c.req.param("id")), eq(msg.orgId, u.orgId))).get();
    if (!m) return notFound(c);
    const found = await channelFor(d, u, m.channelId);
    if (!found) return notFound(c);
    // Only your own words, and only while you can still post here.
    if (m.authorUserId !== u.userId || u.viewAsBy || m.removedAt || !found.access.post) return forbidden(c);
    const { body } = ChatEditInput.parse(await c.req.json());
    assertNoPatientInfo(body);
    if (body === m.body) return c.json({ ok: true });
    const editedAt = nowIso();
    await d.update(msg).set({ body, editedAt }).where(eq(msg.id, m.id));
    await refreshPreview(d, found.channel, m, chatPreview(body, !!m.shiftId));
    c.executionCtx.waitUntil(emitPatch(c.env, u.orgId, found.channel, m.id, { body, editedAt }));
    // Someone newly @mentioned by the edit is told; people already told aren't told again.
    if (body.includes("@")) {
      const channel = found.channel;
      const { people, quiet } = await chatMentionables(d, u.orgId, channel);
      c.executionCtx.waitUntil(
        recordMentions(c.env, {
          people,
          orgId: u.orgId,
          by: { userId: u.userId, name: u.name },
          where: "chat",
          entityId: channel.id,
          sourceId: m.id,
          text: body,
          link: m.parentId ? threadLink(channel.id, m.parentId) : `/chat/${channel.id}`,
          place: channel.kind === "direct" ? "a direct message" : `#${channel.name}`,
          canSee: async (ids) => new Set(ids.filter((id) => !quiet.has(id) && people.some((p) => p.userId === id))),
        }),
      );
    }
    return c.json({ ok: true, editedAt });
  })
  .post("/messages/:id/react", async (c) => {
    const u = c.var.user;
    if (u.viewAsBy) return forbidden(c);
    const d = db(c.env.DB);
    const m = await d.select().from(msg).where(and(eq(msg.id, c.req.param("id")), eq(msg.orgId, u.orgId))).get();
    if (!m) return notFound(c);
    const found = await channelFor(d, u, m.channelId);
    if (!found) return notFound(c);
    // Reading a channel is enough to react (Announcements too); removed messages can't be.
    if (m.removedAt) return forbidden(c);
    const { emoji, on } = ChatReactInput.parse(await c.req.json());
    if (!(await setReaction(d, m.id, u.userId, emoji, on, CHAT_REACTIONS_PER_MESSAGE))) return c.json({ error: "too_many", message: "This message has all the reactions it can take." }, 409);
    const p = await reactionPatch(d, m.id);
    c.executionCtx.waitUntil(emitPatch(c.env, u.orgId, found.channel, m.id, p));
    return c.json(p);
  })
  .get("/messages/:id/thread", async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const root = await d.select().from(msg).where(and(eq(msg.id, c.req.param("id")), eq(msg.orgId, u.orgId))).get();
    if (!root || root.parentId) return notFound(c);
    if (!(await channelFor(d, u, root.channelId))) return notFound(c);
    const [replies, state] = await Promise.all([threadReplies(d, u.orgId, root.id), threadState(d, root.id, u.userId)]);
    const views = await messageViews(d, u, [root, ...replies]);
    return c.json({ root: views[0]!, replies: views.slice(1), ...state } satisfies ChatThreadPage);
  })
  .post("/messages/:id/thread/read", async (c) => {
    const u = c.var.user;
    if (u.viewAsBy) return c.json({ ok: true });
    const d = db(c.env.DB);
    const root = await d.select().from(msg).where(and(eq(msg.id, c.req.param("id")), eq(msg.orgId, u.orgId))).get();
    if (!root || root.parentId || !(await channelFor(d, u, root.channelId))) return notFound(c);
    const { seq } = ChatReadInput.parse(await c.req.json().catch(() => ({})));
    await markThreadRead(d, root, u.userId, seq);
    return c.json({ ok: true });
  })
  .put("/messages/:id/thread/follow", async (c) => {
    const u = c.var.user;
    if (u.viewAsBy) return forbidden(c);
    const d = db(c.env.DB);
    const root = await d.select().from(msg).where(and(eq(msg.id, c.req.param("id")), eq(msg.orgId, u.orgId))).get();
    if (!root || root.parentId || !(await channelFor(d, u, root.channelId))) return notFound(c);
    const { following } = ChatFollowInput.parse(await c.req.json());
    if (following) await follow(d, root.id, root.channelId, [u.userId]);
    else
      await d
        .insert(schema.chatThreadFollows)
        .values({ rootId: root.id, userId: u.userId, channelId: root.channelId, following: false })
        .onConflictDoUpdate({ target: [schema.chatThreadFollows.rootId, schema.chatThreadFollows.userId], set: { following: false, alertPending: false } });
    return c.json({ ok: true, following });
  })
  .get("/threads", async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    return c.json(await followedThreads(d, u, await readableNames(d, u), (rows) => messageViews(d, u, rows)));
  })
  .get("/mentions", async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    return c.json(await chatMentions(d, u, await readableNames(d, u)));
  })
  // ---- Mine only: drafts, saved, sent (docs/adr/0063) ----
  .get("/drafts", async (c) => c.json(await listDrafts(db(c.env.DB), c.var.user)))
  .put("/channels/:id/draft", async (c) => {
    const u = c.var.user;
    if (u.viewAsBy) return c.json({ ok: true, updatedAt: null });
    const d = db(c.env.DB);
    const found = await channelFor(d, u, c.req.param("id"));
    if (!found) return notFound(c);
    const { body } = ChatDraftInput.parse(await c.req.json());
    assertNoPatientInfo(body);
    return c.json({ ok: true, updatedAt: await saveDraft(d, u, found.channel.id, body) });
  })
  .get("/saved", async (c) => c.json(await listSaved(db(c.env.DB), c.var.user)))
  .put("/messages/:id/save", async (c) => {
    const u = c.var.user;
    if (u.viewAsBy) return forbidden(c);
    const d = db(c.env.DB);
    const m = await d.select({ id: msg.id, channelId: msg.channelId }).from(msg).where(and(eq(msg.id, c.req.param("id")), eq(msg.orgId, u.orgId))).get();
    if (!m || !(await channelFor(d, u, m.channelId))) return notFound(c);
    const { saved } = ChatSaveInput.parse(await c.req.json());
    await setSaved(d, u, m, saved);
    return c.json({ ok: true });
  })
  .get("/sent", async (c) => {
    const before = c.req.query("before") || null;
    if (before && Number.isNaN(Date.parse(before))) return c.json({ error: "bad_request" }, 400);
    return c.json(await listSent(db(c.env.DB), c.var.user, before));
  })
  .get("/search", async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 200);
    return c.json(await searchChat(db(c.env.DB), c.env.DB, c.var.user, q));
  })
  .get("/people", async (c) => c.json(await people(db(c.env.DB), c.var.user, (c.req.query("q") ?? "").trim().slice(0, 40))))
  .post("/direct", async (c) => {
    const u = c.var.user;
    if (u.viewAsBy) return forbidden(c);
    const { userId } = ChatDirectInput.parse(await c.req.json());
    const row = await directChannel(db(c.env.DB), u.orgId, u, userId);
    if (!row) return notFound(c);
    return c.json({ id: row.id });
  });
