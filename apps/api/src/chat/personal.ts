/**
 * The chat things that belong to one person (docs/adr/0063): drafts that follow them between
 * devices, messages they saved for later, and the messages they sent. Nobody else ever sees these,
 * managers included. Only chats the person can still read are shown: losing access to a chat hides
 * its drafts and saved messages too (the rows stay, harmless, until the chat is removed).
 */
import { and, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import type { ChatDraftView, ChatPlace, ChatSavedItem, ChatSentPage } from "@scribe-ops/shared";
import { nowIso, schema, type DB } from "../db/client";
import type { SessionUser } from "../env";
import { messageViews, visibleChannels } from "./service";

const drafts = schema.chatDrafts;
const saved = schema.chatSaved;
const msg = schema.chatMessages;

/** How many saved messages the list shows (newest saved first). */
export const SAVED_LIMIT = 200;
/** Sent messages per page. */
export const SENT_PAGE = 30;

async function places(d: DB, u: SessionUser): Promise<Map<string, ChatPlace>> {
  const { visible } = await visibleChannels(d, u);
  return new Map(visible.map((v) => [v.row.id, { id: v.row.id, name: v.row.name, kind: v.row.kind }]));
}

/** Which of these messages I saved. */
export async function savedIds(d: DB, userId: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 90) {
    const rows = await d
      .select({ id: saved.messageId })
      .from(saved)
      .where(and(eq(saved.userId, userId), inArray(saved.messageId, ids.slice(i, i + 90))));
    for (const r of rows) out.add(r.id);
  }
  return out;
}

// ---- Drafts ------------------------------------------------------------------------------------

export async function listDrafts(d: DB, u: SessionUser): Promise<ChatDraftView[]> {
  const [rows, readable] = await Promise.all([
    d.select().from(drafts).where(and(eq(drafts.userId, u.userId), eq(drafts.orgId, u.orgId))).orderBy(desc(drafts.updatedAt)),
    places(d, u),
  ]);
  return rows.filter((r) => readable.has(r.channelId)).map((r) => ({ channelId: r.channelId, body: r.body, updatedAt: r.updatedAt }));
}

/** Saves (or with empty text removes) my draft in a chat. Returns when it was saved. */
export async function saveDraft(d: DB, u: SessionUser, channelId: string, body: string): Promise<string | null> {
  if (!body.trim()) {
    await clearDraft(d, u.userId, channelId);
    return null;
  }
  const updatedAt = nowIso();
  await d
    .insert(drafts)
    .values({ userId: u.userId, channelId, orgId: u.orgId, body, updatedAt })
    .onConflictDoUpdate({ target: [drafts.userId, drafts.channelId], set: { body, updatedAt } });
  return updatedAt;
}

export async function clearDraft(d: DB, userId: string, channelId: string): Promise<void> {
  await d.delete(drafts).where(and(eq(drafts.userId, userId), eq(drafts.channelId, channelId)));
}

// ---- Saved -------------------------------------------------------------------------------------

export async function setSaved(d: DB, u: SessionUser, m: { id: string; channelId: string }, on: boolean): Promise<void> {
  if (on) {
    await d.insert(saved).values({ userId: u.userId, messageId: m.id, orgId: u.orgId, channelId: m.channelId, savedAt: nowIso() }).onConflictDoNothing();
  } else {
    await d.delete(saved).where(and(eq(saved.userId, u.userId), eq(saved.messageId, m.id)));
  }
}

/** My saved messages, newest saved first. Removed messages show as removed, so I can let them go. */
export async function listSaved(d: DB, u: SessionUser): Promise<ChatSavedItem[]> {
  const [rows, readable] = await Promise.all([
    d
      .select({ m: msg, savedAt: saved.savedAt })
      .from(saved)
      .innerJoin(msg, eq(msg.id, saved.messageId))
      .where(and(eq(saved.userId, u.userId), eq(saved.orgId, u.orgId)))
      .orderBy(desc(saved.savedAt))
      .limit(SAVED_LIMIT),
    places(d, u),
  ]);
  const mine = rows.filter((r) => readable.has(r.m.channelId));
  const views = await messageViews(d, u, mine.map((r) => r.m));
  return mine.map((r, i) => ({ message: views[i]!, channel: readable.get(r.m.channelId)!, savedAt: r.savedAt }));
}

// ---- Sent --------------------------------------------------------------------------------------

/** Messages I wrote, newest first, in chats I can still read. Removed ones are left out. */
export async function listSent(d: DB, u: SessionUser, before: string | null): Promise<ChatSentPage> {
  const readable = await places(d, u);
  const ids = [...readable.keys()];
  if (!ids.length) return { items: [], before: null };
  const rows = await d
    .select()
    .from(msg)
    .where(
      and(
        eq(msg.authorUserId, u.userId),
        eq(msg.orgId, u.orgId),
        isNull(msg.removedAt),
        before ? lt(msg.createdAt, before) : undefined,
        ids.length <= 90 ? inArray(msg.channelId, ids) : undefined,
      ),
    )
    .orderBy(desc(msg.createdAt), desc(msg.id))
    .limit(SENT_PAGE * 2 + 1);
  // More than 90 chats: filter here instead of in the query (D1 caps bound parameters).
  const kept = rows.filter((r) => readable.has(r.channelId));
  const page = kept.slice(0, SENT_PAGE);
  const views = await messageViews(d, u, page);
  const last = rows.length > SENT_PAGE ? (page.at(-1) ?? rows.at(-1)) : undefined;
  return { items: page.map((r, i) => ({ message: views[i]!, channel: readable.get(r.channelId)! })), before: last ? last.createdAt : null };
}
