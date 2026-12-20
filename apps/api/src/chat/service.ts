/**
 * Chat (docs/adr/0024): channels, who may read and post, message views with Open Shift cards,
 * and alerts. Routes are in routes/chat.ts; the automatic Open Shift cards come from
 * chat/subscribers.ts.
 *
 * Live (docs/adr/0060): every message gets a running number in its channel. After a write the
 * org's LiveHub (live/hub.ts) sends the new message itself to the sockets of the people who read
 * that channel, and nobody else's, so a direct message only ever reaches its two people.
 * Clients that missed something catch up with ?after=<number>.
 */
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  ancestorAt,
  isOutsideLogin,
  CHAT_PAGE_SIZE,
  siteInClientScope,
  chatAccess,
  isSnoozed,
  chatPreview,
  isManager,
  mentionsChannel,
  ROLE_LABELS,
  seesAllDivisions,
  sortChannels,
  type ChatChannelKind,
  type ChatChannelView,
  type ChatMessageView,
  type ChatShiftCard,
  type Role,
} from "@scribe-ops/shared";
import { db, newId, nowIso, schema, type DB } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { emitChat } from "../live/hub";
import { notify } from "../notifications/notify";
import { savedIds } from "./personal";
import { clientsOfScribes, loadWall, managerClientScopes, meetable, wallScopeOf, type Wall } from "../clients/wall";
import { afterReply, alertThread, reactionsOf } from "./threads";

const ch = schema.chatChannels;
const msg = schema.chatMessages;
const reads = schema.chatReads;
const members = schema.chatMembers;

export type ChannelRow = typeof ch.$inferSelect;
export interface Access {
  read: boolean;
  post: boolean;
  moderate: boolean;
}

/** Names of the channels every org has. */
export const MAIN_NAME = "Main chat";
export const MAIN_DESCRIPTION = "Open shifts, pickups and last-minute call-outs";
export const ANNOUNCEMENTS_NAME = "Announcements";
export const ANNOUNCEMENTS_DESCRIPTION = "News from the managers";

export const CLIENT_CHAT_DESCRIPTION = "Home chat: open shifts, pickups and call-outs";

/** The home chat of a wall group: a Client's home chat, a Division's channel, or a home chat for a group at the company's own Level (docs/adr/0056). */
export function homeChatKey(wall: Pick<Wall, "anchor">, group: string): string {
  return wall.anchor === "client" ? `client:${group}` : wall.anchor === "division" ? `division:${group}` : `group:${group}`;
}

/**
 * Makes the Main chat, Announcements, one home chat per wall group and one channel per Division,
 * when missing. Once the wall has a group, workers of different groups never share a chat
 * (docs/adr/0035): the Main chat is archived and each group's home chat takes its place. It
 * comes back if the wall is taken away or emptied. With the wall at Clients (the default) the
 * groups are Clients; at Divisions, each Division's channel is the home chat; at another Level,
 * each Node there gets one. Home chats of groups that are no longer walled are archived.
 * Cheap: five reads, rare writes.
 */
export async function ensureOrgChannels(d: DB, orgId: string): Promise<void> {
  const [have, divs, clients, wall] = await Promise.all([
    d
      .select({ id: ch.id, key: ch.uniqueKey, kind: ch.kind, name: ch.name, archivedAt: ch.archivedAt })
      .from(ch)
      .where(and(eq(ch.orgId, orgId), inArray(ch.kind, ["everyone", "announcements", "client", "division"]))),
    d.select({ id: schema.divisions.id, name: schema.divisions.name }).from(schema.divisions).where(eq(schema.divisions.orgId, orgId)),
    d.select({ id: schema.clients.id, name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.orgId, orgId)),
    loadWall(d, orgId),
  ]);
  const groups =
    wall.anchor === "client" || !wall.tree || !wall.levelId
      ? []
      : [...wall.tree.nodes.values()].filter((n) => n.levelId === wall.levelId).map((n) => ({ id: n.id, name: n.name }));
  const byKey = new Map(have.map((h) => [h.key, h]));
  const homes = wall.anchor === "client" ? clients.map((v) => ({ key: `client:${v.id}`, name: v.name })) : wall.anchor ? [] : groups.map((v) => ({ key: `group:${v.id}`, name: v.name }));
  const wanted = [
    { kind: "everyone" as const, uniqueKey: "everyone", name: MAIN_NAME, description: MAIN_DESCRIPTION, divisionId: null, clientId: null, nodeId: null },
    { kind: "announcements" as const, uniqueKey: "announcements", name: ANNOUNCEMENTS_NAME, description: ANNOUNCEMENTS_DESCRIPTION, divisionId: null, clientId: null, nodeId: null },
    ...(wall.anchor === "client" ? clients.map((v) => ({ kind: "client" as const, uniqueKey: `client:${v.id}`, name: v.name, description: CLIENT_CHAT_DESCRIPTION, divisionId: null, clientId: v.id, nodeId: null })) : []),
    ...(wall.anchor === null ? groups.map((v) => ({ kind: "client" as const, uniqueKey: `group:${v.id}`, name: v.name, description: CLIENT_CHAT_DESCRIPTION, divisionId: null, clientId: null, nodeId: v.id })) : []),
    ...divs.map((v) => ({ kind: "division" as const, uniqueKey: `division:${v.id}`, name: v.name, description: null, divisionId: v.id, clientId: null, nodeId: null })),
  ].filter((w) => !byKey.has(w.uniqueKey));
  for (const w of wanted) {
    await d.insert(ch).values({ id: newId("chc"), orgId, ...w }).onConflictDoNothing();
  }
  // Home chats follow their group's name, and only the current wall's groups keep theirs open.
  const homeKeys = new Set(homes.map((h) => h.key));
  for (const h of homes) {
    const row = byKey.get(h.key);
    if (row && row.name !== h.name) await d.update(ch).set({ name: h.name }).where(eq(ch.id, row.id));
    if (row?.archivedAt) await d.update(ch).set({ archivedAt: null }).where(eq(ch.id, row.id));
  }
  for (const row of have) {
    if (row.kind === "client" && row.key && !homeKeys.has(row.key) && !row.archivedAt) await d.update(ch).set({ archivedAt: nowIso() }).where(eq(ch.id, row.id));
  }
  const main = byKey.get("everyone");
  const mainKey = and(eq(ch.orgId, orgId), eq(ch.uniqueKey, "everyone"));
  if (wall.on && !main?.archivedAt) await d.update(ch).set({ archivedAt: nowIso() }).where(mainKey);
  if (main && !wall.on && main.archivedAt) await d.update(ch).set({ archivedAt: null }).where(mainKey);
}

/**
 * Divisions whose channels the user is in: every one for senior roles, a Chief Scribe's own,
 * and a Scribe's Home Divisions (scribe_divisions, set on their profile; Ale, 2026-12-17).
 */
export async function chatDivisionIds(d: DB, u: Pick<SessionUser, "role" | "divisionIds" | "scribeId">): Promise<"all" | string[]> {
  // A Senior Chief Scribe limited to some Clients is held back by the channel's Client in accessFor.
  if (seesAllDivisions(u.role)) return "all";
  if (isManager(u.role)) return u.divisionIds ?? [];
  if (!u.scribeId) return [];
  const rows = await d.select({ id: schema.scribeDivisions.divisionId }).from(schema.scribeDivisions).where(eq(schema.scribeDivisions.scribeId, u.scribeId));
  return rows.map((r) => r.id);
}

/** What decides chat access for one person: their Divisions, their Clients and the wall. */
export interface ChatViewer {
  divisions: "all" | string[];
  clients: "all" | readonly string[];
  wall: Wall;
}

export async function chatViewer(d: DB, u: SessionUser): Promise<ChatViewer> {
  const wall = await loadWall(d, u.orgId);
  const [divisions, clients] = await Promise.all([chatDivisionIds(d, u), wallScopeOf(d, u, wall)]);
  return { divisions, clients, wall };
}

/**
 * The wall group a channel is kept to: a home chat's own, a Division channel's Division's, or a
 * topic channel kept to one Client: that Client's group. When the wall sits below Clients a
 * Client spans several groups, so the channel is held to people who see every group (fails closed).
 */
export function channelClient(c: Pick<ChannelRow, "kind" | "clientId" | "divisionId"> & { nodeId?: string | null }, wall: Wall): string | null {
  if (c.nodeId) return c.nodeId;
  if (c.clientId) {
    if (wall.anchor === "client" || !wall.tree || !wall.levelId) return c.clientId;
    return ancestorAt(wall.tree, c.clientId, wall.levelId) ?? `spans:${c.clientId}`;
  }
  if (c.kind === "division" && c.divisionId) return wall.divisionGroup.get(c.divisionId) ?? null;
  return null;
}

export function accessFor(c: ChannelRow, u: Pick<SessionUser, "role">, viewer: ChatViewer, member: boolean): Access {
  if (c.archivedAt) return { read: false, post: false, moderate: false };
  return chatAccess({
    kind: c.kind,
    divisionId: c.divisionId,
    role: u.role,
    divisionIds: viewer.divisions === "all" ? [] : viewer.divisions,
    member,
    managersOnly: c.managersOnly,
    clientId: channelClient(c, viewer.wall),
    clientScope: viewer.clients,
  });
}

/** A channel and what the user may do in it, or null when they can't see it (answer 404). */
export async function channelFor(d: DB, u: SessionUser, channelId: string): Promise<{ channel: ChannelRow; access: Access } | null> {
  const channel = await d.select().from(ch).where(and(eq(ch.id, channelId), eq(ch.orgId, u.orgId))).get();
  if (!channel) return null;
  const member =
    channel.kind === "direct" &&
    !!(await d.select({ u: members.userId }).from(members).where(and(eq(members.channelId, channelId), eq(members.userId, u.userId))).get());
  const access = accessFor(channel, u, await chatViewer(d, u), member);
  return access.read ? { channel, access } : null;
}

const weekAgo = () => new Date(Date.now() - 7 * 86_400_000).toISOString();

/** The channels a user can read right now, with what they may do there. Reads only. */
export async function visibleChannels(d: DB, u: SessionUser): Promise<{ visible: { row: ChannelRow; access: Access }[]; direct: { channel: ChannelRow }[] }> {
  const [shared, direct, viewer] = await Promise.all([
    d
      .select()
      .from(ch)
      .where(and(eq(ch.orgId, u.orgId), isNull(ch.archivedAt), inArray(ch.kind, ["everyone", "announcements", "client", "division", "topic"]))),
    d
      .select({ channel: ch })
      .from(members)
      .innerJoin(ch, eq(ch.id, members.channelId))
      .where(and(eq(members.userId, u.userId), eq(ch.orgId, u.orgId), isNull(ch.archivedAt))),
    chatViewer(d, u),
  ]);
  const visible: { row: ChannelRow; access: Access }[] = [
    ...shared.map((row) => ({ row, access: accessFor(row, u, viewer, false) })),
    ...direct.map((r) => ({ row: r.channel, access: accessFor(r.channel, u, viewer, true) })),
  ].filter((v) => v.access.read);
  return { visible, direct };
}

/** Ids of the channels whose new messages the user's live socket gets (docs/adr/0060). */
export async function liveChannelIds(d: DB, u: SessionUser): Promise<string[]> {
  if (isOutsideLogin(u.role)) return [];
  return (await visibleChannels(d, u)).visible.map((v) => v.row.id);
}

/** Names of the channels a user can read, by id, without unread counts (Threads and Mentions views). */
export async function readableNames(d: DB, u: SessionUser): Promise<Map<string, { name: string; kind: ChatChannelKind }>> {
  const { visible, direct } = await visibleChannels(d, u);
  const [divNames, others] = await Promise.all([
    d.select({ id: schema.divisions.id, name: schema.divisions.name }).from(schema.divisions).where(eq(schema.divisions.orgId, u.orgId)),
    direct.length
      ? d
          .select({ channelId: members.channelId, name: schema.users.name })
          .from(members)
          .innerJoin(schema.users, eq(schema.users.id, members.userId))
          .where(and(inArray(members.channelId, direct.slice(0, 90).map((r) => r.channel.id)), sql`${members.userId} <> ${u.userId}`))
      : [],
  ]);
  const divName = new Map(divNames.map((v) => [v.id, v.name]));
  const other = new Map(others.map((o) => [o.channelId, o.name]));
  return new Map(
    visible.map(({ row }) => [
      row.id,
      { kind: row.kind, name: row.kind === "division" ? (divName.get(row.divisionId ?? "") ?? row.name) : row.kind === "direct" ? (other.get(row.id) ?? "Direct message") : row.name },
    ]),
  );
}

/** Every channel the user can see, with unread counts. */
export async function listChannels(d: DB, u: SessionUser): Promise<ChatChannelView[]> {
  await ensureOrgChannels(d, u.orgId);
  const { visible, direct } = await visibleChannels(d, u);
  // A direct channel shows once someone has written in it, or when I opened it.
  if (!visible.length) return [];
  const ids = visible.map((v) => v.row.id);
  const [myReads, divNames, others, pins] = await Promise.all([
    d.select().from(reads).where(and(eq(reads.userId, u.userId), inArray(reads.channelId, ids))),
    d.select({ id: schema.divisions.id, name: schema.divisions.name }).from(schema.divisions).where(eq(schema.divisions.orgId, u.orgId)),
    direct.length
      ? d
          .select({ channelId: members.channelId, userId: schema.users.id, name: schema.users.name, role: schema.users.role })
          .from(members)
          .innerJoin(schema.users, eq(schema.users.id, members.userId))
          .where(and(inArray(members.channelId, direct.map((r) => r.channel.id)), sql`${members.userId} <> ${u.userId}`))
      : [],
    d
      .select({ channelId: msg.channelId, n: sql<number>`count(*)` })
      .from(msg)
      .where(and(inArray(msg.channelId, ids), sql`${msg.pinnedAt} IS NOT NULL`, isNull(msg.removedAt)))
      .groupBy(msg.channelId),
  ]);
  const readOf = new Map(myReads.map((r) => [r.channelId, r]));
  const divName = new Map(divNames.map((v) => [v.id, v.name]));
  const otherOf = new Map(others.map((o) => [o.channelId, o]));
  const pinsOf = new Map(pins.map((p) => [p.channelId, Number(p.n)]));
  // Unread = newer than my read place by number (docs/adr/0060); never read: the last week.
  // Counted only where the channel has moved past my place (bounded: at most 100 rows each).
  const unread = await Promise.all(
    visible.map(async ({ row }) => {
      const mine = readOf.get(row.id);
      const after = mine ? mine.lastReadSeq : null;
      if (!row.lastMessageAt || (after !== null && row.lastSeq <= after)) return 0;
      const where = after !== null ? sql`seq > ${after}` : sql`created_at > ${weekAgo()}`;
      const r = await d.get<{ n: number }>(
        sql`SELECT count(*) AS n FROM (SELECT 1 FROM chat_messages WHERE channel_id = ${row.id} AND ${where} AND parent_id IS NULL AND removed_at IS NULL AND (author_user_id IS NULL OR author_user_id <> ${u.userId}) LIMIT 100)`,
      );
      return Math.min(99, Number(r?.n ?? 0));
    }),
  );
  const out = visible
    .filter(({ row }) => row.kind !== "direct" || !!row.lastMessageAt || readOf.has(row.id))
    .map(({ row, access }): ChatChannelView => {
      const other = otherOf.get(row.id);
      return {
        id: row.id,
        kind: row.kind,
        name: row.kind === "division" ? (divName.get(row.divisionId ?? "") ?? row.name) : row.kind === "direct" ? (other?.name ?? "Direct message") : row.name,
        description: row.kind === "direct" && other ? ROLE_LABELS[other.role as Role] : row.description,
        divisionId: row.divisionId,
        clientId: row.clientId,
        managersOnly: row.managersOnly,
        pinned: pinsOf.get(row.id) ?? 0,
        other: other ? { userId: other.userId, name: other.name, role: other.role } : null,
        canPost: access.post,
        canModerate: access.moderate,
        unread: unread[ids.indexOf(row.id)] ?? 0,
        ...snoozeView(readOf.get(row.id)),
        lastMessage: row.lastMessageAt ? { preview: row.lastMessagePreview ?? "", authorName: row.lastMessageAuthor ?? "", at: row.lastMessageAt } : null,
        lastSeq: row.lastSeq,
        lastReadSeq: readOf.get(row.id)?.lastReadSeq ?? 0,
      };
    });
  return sortChannels(out);
}

/** Builds message views, with each Open Shift card's state as the viewer sees it. */
export async function messageViews(d: DB, u: SessionUser, rows: (typeof msg.$inferSelect)[]): Promise<ChatMessageView[]> {
  const shiftIds = [...new Set(rows.flatMap((r) => (r.shiftId && !r.removedAt ? [r.shiftId] : [])))];
  const [cards, reactions, saved] = await Promise.all([
    shiftCards(d, u, shiftIds),
    reactionsOf(d, rows.filter((r) => !r.removedAt).map((r) => r.id), u.userId),
    savedIds(d, u.userId, rows.map((r) => r.id)),
  ]);
  return rows.map((r) => ({
    id: r.id,
    channelId: r.channelId,
    authorUserId: r.authorUserId,
    authorName: r.authorName,
    authorRole: r.authorRole,
    mine: !!r.authorUserId && r.authorUserId === u.userId,
    body: r.removedAt ? null : r.body,
    shift: r.removedAt || !r.shiftId ? null : (cards.get(r.shiftId) ?? null),
    pinnedAt: r.removedAt ? null : r.pinnedAt,
    createdAt: r.createdAt,
    removedBy: r.removedAt ? (r.removedBy ?? "author") : null,
    seq: r.seq ?? 0,
    sendKey: r.authorUserId === u.userId ? r.sendKey : null,
    parentId: r.parentId,
    replyCount: r.replyCount,
    lastReplyAt: r.lastReplyAt,
    editedAt: r.removedAt ? null : r.editedAt,
    reactions: r.removedAt ? [] : (reactions.get(r.id) ?? []),
    saved: saved.has(r.id),
  }));
}

export async function shiftCards(d: DB, u: Pick<SessionUser, "orgId" | "scribeId">, ids: string[]): Promise<Map<string, ChatShiftCard>> {
  if (!ids.length) return new Map();
  const { shifts, providers, sites, scribes } = schema;
  const rows = await d
    .select({
      id: shifts.id,
      providerName: providers.name,
      siteName: sites.name,
      siteTimezone: sites.timezone,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      status: shifts.status,
      fillMode: shifts.fillMode,
      incentiveCents: shifts.incentiveCents,
      precharted: shifts.precharted,
      postedAt: shifts.postedAt,
      scribeId: shifts.scribeId,
      scribeName: scribes.name,
      draft: shifts.draft,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
    .where(and(eq(shifts.orgId, u.orgId), inArray(shifts.id, ids.slice(0, 90))));
  const now = Date.now();
  return new Map(
    rows
      .filter((r) => !r.draft)
      .map((r) => {
        const state: ChatShiftCard["state"] =
          r.status === "cancelled"
            ? "cancelled"
            : Date.parse(r.startsAt) <= now
              ? "started"
              : r.status === "open"
                ? "open"
                : r.postedAt
                  ? "posted"
                  : "filled";
        return [
          r.id,
          {
            id: r.id,
            providerName: r.providerName,
            siteName: r.siteName,
            siteTimezone: r.siteTimezone,
            startsAt: r.startsAt,
            endsAt: r.endsAt,
            state,
            fillMode: r.fillMode,
            incentiveCents: r.incentiveCents,
            precharted: r.precharted,
            postedByName: r.postedAt && r.status === "assigned" ? (r.scribeName ?? null) : null,
            mine: !!u.scribeId && r.scribeId === u.scribeId,
          },
        ];
      }),
  );
}

export async function messagesPage(d: DB, u: SessionUser, channelId: string, before: string | null) {
  const rows = await d
    .select()
    .from(msg)
    .where(and(eq(msg.channelId, channelId), eq(msg.orgId, u.orgId), isNull(msg.parentId), before ? lt(msg.createdAt, before) : undefined))
    .orderBy(desc(msg.createdAt), desc(msg.id))
    .limit(CHAT_PAGE_SIZE + 1);
  const more = rows.length > CHAT_PAGE_SIZE;
  const page = rows.slice(0, CHAT_PAGE_SIZE).reverse();
  return { messages: await messageViews(d, u, page), before: more && page[0] ? page[0].createdAt : null };
}

/** Messages newer than a number, oldest first, for a client catching up after a dropped connection. Thread replies included. */
export const AFTER_LIMIT = 100;
export async function messagesAfter(d: DB, u: SessionUser, channelId: string, after: number) {
  const rows = await d
    .select()
    .from(msg)
    .where(and(eq(msg.channelId, channelId), eq(msg.orgId, u.orgId), gt(msg.seq, after)))
    .orderBy(asc(msg.seq))
    .limit(AFTER_LIMIT + 1);
  const more = rows.length > AFTER_LIMIT;
  return { messages: await messageViews(d, u, rows.slice(0, AFTER_LIMIT)), before: null, more };
}

export async function pinnedMessages(d: DB, u: SessionUser, channelId: string) {
  const rows = await d
    .select()
    .from(msg)
    .where(and(eq(msg.channelId, channelId), eq(msg.orgId, u.orgId), sql`${msg.pinnedAt} IS NOT NULL`, isNull(msg.removedAt)))
    .orderBy(desc(msg.pinnedAt))
    .limit(50);
  return messageViews(d, u, rows);
}

export interface Author {
  userId: string | null;
  name: string;
  role: "manager" | "scribe" | "system";
}

/**
 * Saves a message with the channel's next number, updates the channel's preview, sends it live to
 * the channel's readers and alerts. Returns the row, or null if it was a duplicate automatic card.
 * A send with a sendKey already saved returns that first copy and sends nothing again.
 */
export async function postMessage(
  env: Bindings,
  exec: { waitUntil(p: Promise<unknown>): void },
  orgId: string,
  channel: ChannelRow,
  author: Author,
  input: { body?: string | null; shiftId?: string | null; dedupeKey?: string | null; sendKey?: string | null; root?: typeof msg.$inferSelect | null },
  opts: { alert?: boolean } = {},
) {
  const d = db(env.DB);
  const sendKey = author.userId ? (input.sendKey ?? null) : null;
  const again = () =>
    d.select().from(msg).where(and(eq(msg.channelId, channel.id), eq(msg.authorUserId, author.userId ?? "-"), eq(msg.sendKey, sendKey ?? "-"))).get();
  if (sendKey) {
    const first = await again();
    if (first) return first;
  }
  if (input.dedupeKey && (await d.select({ id: msg.id }).from(msg).where(and(eq(msg.orgId, orgId), eq(msg.dedupeKey, input.dedupeKey))).get())) return null;
  const createdAt = nowIso();
  const body = input.body?.trim() || null;
  const root = input.root ?? null;
  // Take the next number first: one statement, so two sends at once never get the same one.
  // A thread reply takes a number too, but leaves the channel's preview alone (docs/adr/0061).
  const bumped = await d
    .update(ch)
    .set(root ? { lastSeq: sql`${ch.lastSeq} + 1` } : { lastSeq: sql`${ch.lastSeq} + 1`, lastMessageAt: createdAt, lastMessagePreview: chatPreview(body, !!input.shiftId), lastMessageAuthor: author.name })
    .where(eq(ch.id, channel.id))
    .returning({ seq: ch.lastSeq });
  const seq = bumped[0]?.seq ?? 0;
  const [row] = await d
    .insert(msg)
    .values({
      id: newId("chm"),
      orgId,
      channelId: channel.id,
      authorUserId: author.userId,
      authorName: author.name,
      authorRole: author.role,
      body,
      shiftId: root ? null : (input.shiftId ?? null),
      dedupeKey: input.dedupeKey ?? null,
      seq,
      sendKey,
      parentId: root?.id ?? null,
      createdAt,
    })
    .onConflictDoNothing()
    .returning();
  // Lost a race with the same send (a double tap from two tabs): the number is skipped, which is fine.
  if (!row) return sendKey ? ((await again()) ?? null) : null;
  if (root) {
    const rootNow = await afterReply(d, root, row);
    exec.waitUntil(sendLive(env, d, orgId, channel, row, { id: root.id, ...rootNow }).catch((e) => console.error("chat live failed", e)));
    if (opts.alert !== false)
      exec.waitUntil(
        channelDisplayName(d, channel)
          .then((name) => alertThread(env, orgId, channel, name, root, author, chatPreview(body, false)))
          .catch((e) => console.error("thread alert failed", e)),
      );
    return row;
  }
  if (author.userId) await markRead(d, channel.id, author.userId, createdAt, seq);
  exec.waitUntil(sendLive(env, d, orgId, channel, row).catch((e) => console.error("chat live failed", e)));
  if (opts.alert !== false) exec.waitUntil(alert(env, orgId, channel, author, body, !!input.shiftId).catch((e) => console.error("chat alert failed", e)));
  return row;
}

/**
 * The new message, to the sockets of the channel's readers (docs/adr/0060). A shift card looks
 * different for each reader, so it goes as "refetch this channel" instead. A direct message names
 * its two people, so it reaches them even before their socket knows the channel.
 */
async function sendLive(
  env: Bindings,
  d: DB,
  orgId: string,
  channel: ChannelRow,
  row: typeof msg.$inferSelect,
  root?: { id: string; replyCount: number; lastReplyAt: string; followers: string[] },
): Promise<void> {
  const users = channel.kind === "direct" ? (await d.select({ id: members.userId }).from(members).where(eq(members.channelId, channel.id))).map((r) => r.id) : undefined;
  if (row.shiftId) return emitChat(env, orgId, channel.id, { t: "chat.ch", ch: channel.id }, users);
  const m: ChatMessageView = {
    id: row.id,
    channelId: row.channelId,
    authorUserId: row.authorUserId,
    authorName: row.authorName,
    authorRole: row.authorRole,
    mine: false,
    body: row.body,
    shift: null,
    createdAt: row.createdAt,
    pinnedAt: null,
    removedBy: null,
    seq: row.seq ?? 0,
    sendKey: row.sendKey,
    parentId: row.parentId,
    replyCount: 0,
    lastReplyAt: null,
    editedAt: null,
    reactions: [],
  };
  await emitChat(env, orgId, channel.id, { t: "chat.msg", ch: channel.id, m, ...(root ? { root } : {}) }, users);
}

/** Read up to a message number (default: the newest). Never moves back; "Mark unread" uses markUnread. */
export async function markRead(d: DB, channelId: string, userId: string, at = nowIso(), seq?: number): Promise<void> {
  const upTo = seq ?? sql`(SELECT last_seq FROM chat_channels WHERE id = ${channelId})`;
  await d
    .insert(reads)
    .values({ channelId, userId, lastReadAt: at, lastReadSeq: upTo, alertPending: false })
    .onConflictDoUpdate({ target: [reads.channelId, reads.userId], set: { lastReadAt: at, lastReadSeq: sql`max(${reads.lastReadSeq}, excluded.last_read_seq)`, alertPending: false } });
}

/** Mark as unread from message number `seq` on. */
export async function markUnread(d: DB, channelId: string, userId: string, seq: number): Promise<void> {
  const upTo = Math.max(0, seq - 1);
  await d
    .insert(reads)
    .values({ channelId, userId, lastReadSeq: upTo })
    .onConflictDoUpdate({ target: [reads.channelId, reads.userId], set: { lastReadSeq: upTo } });
}

/** Everyone who can read a channel (for alerts). */
export async function readersOf(d: DB, orgId: string, channel: ChannelRow): Promise<string[]> {
  const u = schema.users;
  if (channel.kind === "direct") {
    return (await d.select({ id: members.userId }).from(members).where(eq(members.channelId, channel.id))).map((r) => r.id);
  }
  const people = await d
    .select({ id: u.id, role: u.role, scribeActive: schema.scribes.active, scribeId: schema.scribes.id })
    .from(u)
    .leftJoin(schema.scribes, eq(schema.scribes.userId, u.id))
    .where(and(eq(u.orgId, orgId), isNull(u.removedAt)));
  // Client logins (docs/adr/0036) never use chat.
  const all = people.filter((p) => !isOutsideLogin(p.role) && (p.role !== "scribe" || p.scribeActive !== false));
  // The client wall (docs/adr/0035): a channel kept to one Client only reaches that Client's people.
  const wall = await loadWall(d, orgId);
  const client = channelClient(channel, wall);
  const active = client ? await inClient(d, orgId, wall, client, all) : all;
  if (channel.kind !== "division") {
    if (channel.kind === "topic" || channel.kind === "everyone" || channel.kind === "announcements" || channel.kind === "client") return active.map((p) => p.id);
  }
  const divisionId = channel.divisionId ?? "";
  const [chiefs, homes] = await Promise.all([
    d.select({ id: schema.managerDivisions.userId }).from(schema.managerDivisions).where(eq(schema.managerDivisions.divisionId, divisionId)),
    d.select({ id: schema.scribeDivisions.scribeId }).from(schema.scribeDivisions).where(eq(schema.scribeDivisions.divisionId, divisionId)),
  ]);
  const chiefSet = new Set(chiefs.map((r) => r.id));
  const homeSet = new Set(homes.map((r) => r.id));
  return active
    .filter((p) => seesAllDivisions(p.role) || (p.role === "chief_scribe" && chiefSet.has(p.id)) || (p.role === "scribe" && !!p.scribeId && homeSet.has(p.scribeId)))
    .map((p) => p.id);
}

/** The people (from readersOf's list) who are in this Client. */
async function inClient<P extends { id: string; role: string; scribeId: string | null }>(d: DB, orgId: string, wall: Wall, clientId: string, list: P[]): Promise<P[]> {
  const scribeIds = list.flatMap((p) => (p.role === "scribe" && p.scribeId ? [p.scribeId] : []));
  const [ofScribes, ofManagers] = await Promise.all([
    clientsOfScribes(d, orgId, wall, scribeIds),
    managerClientScopes(d, wall, list.filter((p) => isManager(p.role as Role))),
  ]);
  return list.filter((p) => {
    if (p.role === "scribe") return !!p.scribeId && (ofScribes.get(p.scribeId) ?? []).includes(clientId);
    const theirs = ofManagers.get(p.id) ?? [];
    return theirs === "all" || theirs.includes(clientId);
  });
}

/**
 * Alerts (bell and push through notify(), docs/adr/0017). Announcements alert everyone every
 * time. Other channels alert once per channel until the person opens it, so a busy chat is one
 * alert, not fifty; muted channels never alert.
 */
async function alert(env: Bindings, orgId: string, channel: ChannelRow, author: Author, body: string | null, card: boolean): Promise<void> {
  if (!author.userId) return;
  const d = db(env.DB);
  let to = (await readersOf(d, orgId, channel)).filter((id) => id !== author.userId);
  if (!to.length) return;
  const mine = await chunked(to, (part) => d.select().from(reads).where(and(eq(reads.channelId, channel.id), inArray(reads.userId, part))));
  const now = new Date();
  const muted = new Set(mine.filter((r) => isSnoozed(r, now)).map((r) => r.userId));
  // "@channel" from a manager (docs/adr/0061): everyone, every time, even with the chat snoozed,
  // unless they turned "Still alert me when @mentioned" off.
  const everyone = author.role === "manager" && channel.kind !== "direct" && mentionsChannel(body);
  if (everyone) {
    const quiet = new Set(mine.filter((r) => isSnoozed(r, now) && !r.mentionsThrough).map((r) => r.userId));
    to = to.filter((id) => !quiet.has(id));
  } else {
    to = to.filter((id) => !muted.has(id));
  }
  if (channel.kind !== "announcements" && !everyone) {
    const pending = new Set(mine.filter((r) => r.alertPending).map((r) => r.userId));
    to = to.filter((id) => !pending.has(id));
  }
  if (!to.length) return;
  const text = chatPreview(body, card);
  const name = await channelDisplayName(d, channel);
  const title = everyone
    ? `${author.name} notified everyone in ${name}`
    : channel.kind === "direct"
      ? `Message from ${author.name}`
      : channel.kind === "announcements"
        ? `Announcement from ${author.name}`
        : `New messages in ${name}`;
  await notify(env, {
    orgId,
    to: { userIds: to },
    kind: "chat_message",
    title,
    body: channel.kind === "direct" || channel.kind === "announcements" ? text : `${author.name}: ${text}`,
    link: `/chat/${channel.id}`,
  });
  if (channel.kind !== "announcements") {
    for (const part of split(to, 40)) {
      await d
        .insert(reads)
        .values(part.map((userId) => ({ channelId: channel.id, userId, alertPending: true })))
        .onConflictDoUpdate({ target: [reads.channelId, reads.userId], set: { alertPending: true } });
    }
  }
}

/** The name people know a channel by (a Division channel follows its Division's name). */
export async function channelDisplayName(d: DB, channel: ChannelRow): Promise<string> {
  if (channel.kind !== "division") return channel.name;
  return (await d.select({ n: schema.divisions.name }).from(schema.divisions).where(eq(schema.divisions.id, channel.divisionId ?? "")).get())?.n ?? channel.name;
}

/** A person's snooze as the chat list shows it. A snooze that ran out shows as off. */
export function snoozeView(r: { muted: boolean; snoozedUntil: string | null; mentionsThrough: boolean } | undefined, now: Date = new Date()) {
  const on = isSnoozed(r, now);
  return { muted: on, snoozedUntil: on && !r!.muted ? r!.snoozedUntil : null, mentionsThrough: r?.mentionsThrough ?? true };
}

/**
 * Who can be @mentioned in a channel: everyone who reads it, Scribes included (inbox #53).
 * Leaves out readers who snoozed it and turned "Still alert me when @mentioned" off.
 */
export async function chatMentionables(d: DB, orgId: string, channel: ChannelRow): Promise<{ people: { userId: string; name: string; role: string }[]; quiet: Set<string> }> {
  const ids = await readersOf(d, orgId, channel);
  if (!ids.length) return { people: [], quiet: new Set() };
  const [people, mine] = await Promise.all([
    chunked(ids, (part) => d.select({ userId: schema.users.id, name: schema.users.name, role: schema.users.role }).from(schema.users).where(inArray(schema.users.id, part))),
    chunked(ids, (part) => d.select().from(reads).where(and(eq(reads.channelId, channel.id), inArray(reads.userId, part)))),
  ]);
  const now = new Date();
  const quiet = new Set(mine.filter((r) => isSnoozed(r, now) && !r.mentionsThrough).map((r) => r.userId));
  return { people: people.sort((a, b) => a.name.localeCompare(b.name)), quiet };
}

function split<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}
async function chunked<T, R>(xs: T[], fn: (part: T[]) => Promise<R[]>): Promise<R[]> {
  const out: R[] = [];
  for (const part of split(xs, 80)) out.push(...(await fn(part)));
  return out;
}

/** Gets or makes the direct channel between two people in the org. */
export async function directChannel(d: DB, orgId: string, me: SessionUser, otherUserId: string): Promise<ChannelRow | null> {
  const other = await d
    .select({ id: schema.users.id, name: schema.users.name })
    .from(schema.users)
    .where(and(eq(schema.users.id, otherUserId), eq(schema.users.orgId, orgId), isNull(schema.users.removedAt)))
    .get();
  if (!other || other.id === me.userId) return null;
  // The client wall (docs/adr/0035): only people who may meet can start a conversation.
  const theirs = await d.select({ role: schema.users.role, scribeId: schema.scribes.id }).from(schema.users).leftJoin(schema.scribes, eq(schema.scribes.userId, schema.users.id)).where(eq(schema.users.id, other.id)).get();
  if (!theirs || !(await meetable(d, me, [{ userId: other.id, role: theirs.role, scribeId: theirs.scribeId }])).length) return null;
  const key = `direct:${[me.userId, other.id].sort().join(":")}`;
  await d.insert(ch).values({ id: newId("chc"), orgId, kind: "direct", name: "Direct message", uniqueKey: key, createdBy: me.userId }).onConflictDoNothing();
  const row = (await d.select().from(ch).where(and(eq(ch.orgId, orgId), eq(ch.uniqueKey, key))).get())!;
  await d.insert(members).values([{ channelId: row.id, userId: me.userId }, { channelId: row.id, userId: other.id }]).onConflictDoNothing();
  // Opening it puts it in my list even before anyone writes.
  await d.insert(reads).values({ channelId: row.id, userId: me.userId, lastReadAt: nowIso() }).onConflictDoNothing();
  return row;
}

/** People the user can start a direct message with: everyone active in the org but them, inside the client wall (docs/adr/0035). */
export async function people(d: DB, u: SessionUser, q: string) {
  const users = schema.users;
  const rows = await d
    .select({ userId: users.id, name: users.name, role: users.role, active: schema.scribes.active, scribeId: schema.scribes.id })
    .from(users)
    .leftJoin(schema.scribes, eq(schema.scribes.userId, users.id))
    .where(
      and(
        eq(users.orgId, u.orgId),
        isNull(users.removedAt),
        sql`${users.id} <> ${u.userId}`,
        q ? sql`lower(${users.name}) LIKE ${`%${q.toLowerCase().replace(/[%_]/g, "")}%`}` : undefined,
      ),
    )
    .orderBy(asc(users.name))
    .limit(200);
  const ok = await meetable(d, u, rows.filter((r) => !isOutsideLogin(r.role) && (r.role !== "scribe" || r.active !== false)));
  return ok.slice(0, 40).map((r) => ({ userId: r.userId, name: r.name, role: ROLE_LABELS[r.role as Role] }));
}

/**
 * Shifts the user may post as a card. Managers: upcoming Open Shifts of their Providers (a
 * Division channel: that Division's). Scribes: upcoming Open Shifts and their own Posted Shifts.
 */
export async function shareableShifts(d: DB, u: SessionUser, channel: ChannelRow | null, providerScope: "all" | string[], onlyId?: string) {
  const { shifts, providers, sites } = schema;
  const now = nowIso();
  const horizon = new Date(Date.now() + 60 * 86_400_000).toISOString();
  const mineOrOpen = isManager(u.role)
    ? eq(shifts.status, "open")
    : or(eq(shifts.status, "open"), and(eq(shifts.status, "assigned"), eq(shifts.scribeId, u.scribeId ?? "-"), sql`${shifts.postedAt} IS NOT NULL`));
  const rows = await d
    .select({
      id: shifts.id,
      providerName: providers.name,
      siteName: sites.name,
      siteTimezone: sites.timezone,
      startsAt: shifts.startsAt,
      endsAt: shifts.endsAt,
      status: shifts.status,
      siteId: shifts.siteId,
    })
    .from(shifts)
    .innerJoin(providers, eq(providers.id, shifts.providerId))
    .innerJoin(sites, eq(sites.id, shifts.siteId))
    .where(
      and(
        eq(shifts.orgId, u.orgId),
        eq(shifts.draft, false),
        mineOrOpen,
        gt(shifts.startsAt, now),
        lt(shifts.startsAt, horizon),
        onlyId ? eq(shifts.id, onlyId) : undefined,
        providerScope === "all" ? undefined : providerScope.length ? inArray(shifts.providerId, providerScope) : sql`0`,
        channel?.kind === "division" && isManager(u.role) ? eq(providers.divisionId, channel.divisionId ?? "-") : undefined,
      ),
    )
    .orderBy(asc(shifts.startsAt))
    .limit(60);
  // The client wall (docs/adr/0035): only Shifts at Sites the user sees, and in a Client's channel only that Client's.
  const wall = await loadWall(d, u.orgId);
  const scope = await wallScopeOf(d, u, wall);
  const here = channel ? channelClient(channel, wall) : null;
  const ok = rows.filter((r) => {
    const site = wall.siteGroup.get(r.siteId) ?? null;
    return siteInClientScope(site, scope) && (!here || site === here);
  });
  return ok.map((r) => ({ id: r.id, providerName: r.providerName, siteName: r.siteName, siteTimezone: r.siteTimezone, startsAt: r.startsAt, endsAt: r.endsAt, posted: r.status === "assigned" }));
}

/** Chat is always on (Settings > Features was removed); kept for callers. */
export async function chatOnFor(_env: Bindings, _orgId: string, _divisionId: string | null): Promise<boolean> {
  return true;
}

export function channelKindLabel(kind: ChatChannelKind): string {
  return { everyone: "Main chat", announcements: "Announcements", client: "Client home chat", division: "Division", topic: "Channel", direct: "Direct message" }[kind];
}
