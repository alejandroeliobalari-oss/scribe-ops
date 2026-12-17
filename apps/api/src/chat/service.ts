/**
 * Chat (docs/adr/0024): channels, who may read and post, message views with Open Shift cards,
 * and alerts. Routes are in routes/chat.ts; the automatic Open Shift cards come from
 * chat/subscribers.ts.
 *
 * Live updates reuse the org's LiveHub (live/hub.ts): after a write the API broadcasts
 * { entity: "chat", id: channelId } and each client refetches only channels it has. The
 * broadcast carries no words, so a direct message is never sent to anyone else's socket.
 */
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  CHAT_PAGE_SIZE,
  chatAccess,
  chatPreview,
  isManager,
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
import { emitLive } from "../live/hub";
import { notify } from "../notifications/notify";
import { loadFlagOverrides } from "../ops/flags";
import { resolveFlag } from "@scribe-ops/shared";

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

/** Makes the Main chat, Announcements and one channel per Division, when missing. Cheap: two reads, rare writes. */
export async function ensureOrgChannels(d: DB, orgId: string): Promise<void> {
  const [have, divs] = await Promise.all([
    d.select({ key: ch.uniqueKey }).from(ch).where(and(eq(ch.orgId, orgId), inArray(ch.kind, ["everyone", "announcements", "division"]))),
    d.select({ id: schema.divisions.id, name: schema.divisions.name }).from(schema.divisions).where(eq(schema.divisions.orgId, orgId)),
  ]);
  const keys = new Set(have.map((h) => h.key));
  const wanted = [
    { kind: "everyone" as const, uniqueKey: "everyone", name: MAIN_NAME, description: MAIN_DESCRIPTION, divisionId: null },
    { kind: "announcements" as const, uniqueKey: "announcements", name: ANNOUNCEMENTS_NAME, description: ANNOUNCEMENTS_DESCRIPTION, divisionId: null },
    ...divs.map((v) => ({ kind: "division" as const, uniqueKey: `division:${v.id}`, name: v.name, description: null, divisionId: v.id })),
  ].filter((w) => !keys.has(w.uniqueKey));
  for (const w of wanted) {
    await d.insert(ch).values({ id: newId("chc"), orgId, ...w }).onConflictDoNothing();
  }
}

/**
 * Divisions whose channels the user is in: every one for senior roles, a Chief Scribe's own,
 * and a Scribe's Home Divisions (scribe_divisions, set on their profile; Ale, 2026-12-17).
 */
export async function chatDivisionIds(d: DB, u: Pick<SessionUser, "role" | "divisionIds" | "scribeId">): Promise<"all" | string[]> {
  if (seesAllDivisions(u.role)) return "all";
  if (isManager(u.role)) return u.divisionIds ?? [];
  if (!u.scribeId) return [];
  const rows = await d.select({ id: schema.scribeDivisions.divisionId }).from(schema.scribeDivisions).where(eq(schema.scribeDivisions.scribeId, u.scribeId));
  return rows.map((r) => r.id);
}

export function accessFor(c: ChannelRow, u: Pick<SessionUser, "role">, divisions: "all" | string[], member: boolean): Access {
  if (c.archivedAt) return { read: false, post: false, moderate: false };
  return chatAccess({
    kind: c.kind,
    divisionId: c.divisionId,
    role: u.role,
    divisionIds: divisions === "all" ? [] : divisions,
    member,
    managersOnly: c.managersOnly,
  });
}

/** A channel and what the user may do in it, or null when they can't see it (answer 404). */
export async function channelFor(d: DB, u: SessionUser, channelId: string): Promise<{ channel: ChannelRow; access: Access } | null> {
  const channel = await d.select().from(ch).where(and(eq(ch.id, channelId), eq(ch.orgId, u.orgId))).get();
  if (!channel) return null;
  const member =
    channel.kind === "direct" &&
    !!(await d.select({ u: members.userId }).from(members).where(and(eq(members.channelId, channelId), eq(members.userId, u.userId))).get());
  const access = accessFor(channel, u, channel.kind === "division" ? await chatDivisionIds(d, u) : [], member);
  return access.read ? { channel, access } : null;
}

const weekAgo = () => new Date(Date.now() - 7 * 86_400_000).toISOString();

/** Every channel the user can see, with unread counts. */
export async function listChannels(d: DB, u: SessionUser): Promise<ChatChannelView[]> {
  await ensureOrgChannels(d, u.orgId);
  const [shared, direct, divisions] = await Promise.all([
    d
      .select()
      .from(ch)
      .where(and(eq(ch.orgId, u.orgId), isNull(ch.archivedAt), inArray(ch.kind, ["everyone", "announcements", "division", "topic"]))),
    d
      .select({ channel: ch })
      .from(members)
      .innerJoin(ch, eq(ch.id, members.channelId))
      .where(and(eq(members.userId, u.userId), eq(ch.orgId, u.orgId), isNull(ch.archivedAt))),
    chatDivisionIds(d, u),
  ]);
  // A direct channel shows once someone has written in it, or when I opened it.
  const visible: { row: ChannelRow; access: Access }[] = [
    ...shared.map((row) => ({ row, access: accessFor(row, u, divisions, false) })),
    ...direct.map((r) => ({ row: r.channel, access: accessFor(r.channel, u, divisions, true) })),
  ].filter((v) => v.access.read);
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
  // Count unread only where the newest message is newer than my last read (bounded: at most 100 rows each).
  const unread = await Promise.all(
    visible.map(async ({ row }) => {
      const since = readOf.get(row.id)?.lastReadAt ?? weekAgo();
      if (!row.lastMessageAt || row.lastMessageAt <= since) return 0;
      const r = await d.get<{ n: number }>(
        sql`SELECT count(*) AS n FROM (SELECT 1 FROM chat_messages WHERE channel_id = ${row.id} AND created_at > ${since} AND removed_at IS NULL AND (author_user_id IS NULL OR author_user_id <> ${u.userId}) LIMIT 100)`,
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
        managersOnly: row.managersOnly,
        pinned: pinsOf.get(row.id) ?? 0,
        other: other ? { userId: other.userId, name: other.name, role: other.role } : null,
        canPost: access.post,
        canModerate: access.moderate,
        unread: unread[ids.indexOf(row.id)] ?? 0,
        muted: readOf.get(row.id)?.muted ?? false,
        lastMessage: row.lastMessageAt ? { preview: row.lastMessagePreview ?? "", authorName: row.lastMessageAuthor ?? "", at: row.lastMessageAt } : null,
      };
    });
  return sortChannels(out);
}

/** Builds message views, with each Open Shift card's state as the viewer sees it. */
export async function messageViews(d: DB, u: SessionUser, rows: (typeof msg.$inferSelect)[]): Promise<ChatMessageView[]> {
  const shiftIds = [...new Set(rows.flatMap((r) => (r.shiftId && !r.removedAt ? [r.shiftId] : [])))];
  const cards = await shiftCards(d, u, shiftIds);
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
    .where(and(eq(msg.channelId, channelId), eq(msg.orgId, u.orgId), before ? lt(msg.createdAt, before) : undefined))
    .orderBy(desc(msg.createdAt), desc(msg.id))
    .limit(CHAT_PAGE_SIZE + 1);
  const more = rows.length > CHAT_PAGE_SIZE;
  const page = rows.slice(0, CHAT_PAGE_SIZE).reverse();
  return { messages: await messageViews(d, u, page), before: more && page[0] ? page[0].createdAt : null };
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

/** Saves a message, updates the channel's preview, broadcasts and alerts. Returns the row, or null if it was a duplicate. */
export async function postMessage(
  env: Bindings,
  exec: { waitUntil(p: Promise<unknown>): void },
  orgId: string,
  channel: ChannelRow,
  author: Author,
  input: { body?: string | null; shiftId?: string | null; dedupeKey?: string | null },
  opts: { alert?: boolean } = {},
) {
  const d = db(env.DB);
  const createdAt = nowIso();
  const body = input.body?.trim() || null;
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
      shiftId: input.shiftId ?? null,
      dedupeKey: input.dedupeKey ?? null,
      createdAt,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) return null;
  await d
    .update(ch)
    .set({ lastMessageAt: createdAt, lastMessagePreview: chatPreview(body, !!input.shiftId), lastMessageAuthor: author.name })
    .where(eq(ch.id, channel.id));
  if (author.userId) await markRead(d, channel.id, author.userId, createdAt);
  // "update": only clients that have this channel refetch (a new channel is "create").
  exec.waitUntil(emitLive(env, orgId, { entity: "chat", id: channel.id, op: "update" }));
  if (opts.alert !== false) exec.waitUntil(alert(env, orgId, channel, author, body, !!input.shiftId).catch((e) => console.error("chat alert failed", e)));
  return row;
}

export async function markRead(d: DB, channelId: string, userId: string, at = nowIso()): Promise<void> {
  await d
    .insert(reads)
    .values({ channelId, userId, lastReadAt: at, alertPending: false })
    .onConflictDoUpdate({ target: [reads.channelId, reads.userId], set: { lastReadAt: at, alertPending: false } });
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
  const active = people.filter((p) => p.role !== "scribe" || p.scribeActive !== false);
  if (channel.kind !== "division") {
    if (channel.kind === "topic" || channel.kind === "everyone" || channel.kind === "announcements") return active.map((p) => p.id);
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
  const muted = new Set(mine.filter((r) => r.muted).map((r) => r.userId));
  to = to.filter((id) => !muted.has(id));
  if (channel.kind !== "announcements") {
    const pending = new Set(mine.filter((r) => r.alertPending).map((r) => r.userId));
    to = to.filter((id) => !pending.has(id));
  }
  if (!to.length) return;
  const text = chatPreview(body, card);
  const name = channel.kind === "division" ? ((await d.select({ n: schema.divisions.name }).from(schema.divisions).where(eq(schema.divisions.id, channel.divisionId ?? "")).get())?.n ?? channel.name) : channel.name;
  const title =
    channel.kind === "direct"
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
  const key = `direct:${[me.userId, other.id].sort().join(":")}`;
  await d.insert(ch).values({ id: newId("chc"), orgId, kind: "direct", name: "Direct message", uniqueKey: key, createdBy: me.userId }).onConflictDoNothing();
  const row = (await d.select().from(ch).where(and(eq(ch.orgId, orgId), eq(ch.uniqueKey, key))).get())!;
  await d.insert(members).values([{ channelId: row.id, userId: me.userId }, { channelId: row.id, userId: other.id }]).onConflictDoNothing();
  // Opening it puts it in my list even before anyone writes.
  await d.insert(reads).values({ channelId: row.id, userId: me.userId, lastReadAt: nowIso() }).onConflictDoNothing();
  return row;
}

/** People the user can start a direct message with (everyone active in the org but them). */
export async function people(d: DB, u: SessionUser, q: string) {
  const users = schema.users;
  const rows = await d
    .select({ userId: users.id, name: users.name, role: users.role, active: schema.scribes.active })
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
    .limit(40);
  return rows.filter((r) => r.role !== "scribe" || r.active !== false).map((r) => ({ userId: r.userId, name: r.name, role: ROLE_LABELS[r.role as Role] }));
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
  return rows.map((r) => ({ id: r.id, providerName: r.providerName, siteName: r.siteName, siteTimezone: r.siteTimezone, startsAt: r.startsAt, endsAt: r.endsAt, posted: r.status === "assigned" }));
}

/** Whether chat is on where this Shift's card would go (cron/event code has no signed-in user). */
export async function chatOnFor(env: Bindings, orgId: string, divisionId: string | null): Promise<boolean> {
  return resolveFlag("chat", await loadFlagOverrides(env, orgId), divisionId ? [divisionId] : []);
}

export function channelKindLabel(kind: ChatChannelKind): string {
  return { everyone: "Main chat", announcements: "Announcements", division: "Division", topic: "Channel", direct: "Direct message" }[kind];
}
