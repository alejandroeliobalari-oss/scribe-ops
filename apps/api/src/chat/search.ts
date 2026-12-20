/**
 * Chat message search (docs/adr/0062): GET /chat/search?q= and the command bar's Messages group.
 *
 * Looks only in the chats the person can open right now (the same list as their channel list,
 * so the client wall and division rules hold), through the FTS5 index chat_messages_fts that
 * migration 0068's triggers keep in step with chat_messages. Newest matches first.
 */
import {
  chatFtsQuery,
  hasChatQuery,
  looseName,
  parseChatQuery,
  type ChatChannelView,
  type ChatSearchHit,
  type ChatSearchResults,
} from "@scribe-ops/shared";
import type { DB } from "../db/client";
import type { SessionUser } from "../env";
import { listChannels } from "./service";

export const SEARCH_LIMIT = 30;

/** The chat an in: filter names: the same name first, else the one whose name starts with it. */
export function findChannel(channels: ChatChannelView[], typed: string): ChatChannelView | null {
  const want = looseName(typed);
  if (!want) return null;
  const names = (c: ChatChannelView) => [c.name, c.other?.name ?? ""].map(looseName).filter(Boolean);
  return channels.find((c) => names(c).includes(want)) ?? channels.find((c) => names(c).some((n) => n.startsWith(want))) ?? null;
}

/** "sam.rivera", "Sam Rivera" and "sam" all become a LIKE pattern on the author's name. */
const namePattern = (typed: string) => {
  const words = typed
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return words.length ? `%${words.join("%")}%` : null;
};

interface Row {
  id: string;
  channel_id: string;
  seq: number | null;
  parent_id: string | null;
  author_name: string;
  created_at: string;
  snip: string;
}

export async function searchChat(d1: DB, raw: D1Database, u: SessionUser, q: string): Promise<ChatSearchResults> {
  const query = parseChatQuery(q);
  const empty: ChatSearchResults = { q, hits: [], more: false, inChannel: null, unknown: null };
  if (!hasChatQuery(query)) return empty;

  const channels = await listChannels(d1, u);
  let inside = channels;
  let inChannel: ChatSearchResults["inChannel"] = null;
  if (query.inChannel) {
    const found = findChannel(channels, query.inChannel);
    if (!found) return { ...empty, unknown: "in" };
    inside = [found];
    inChannel = { id: found.id, name: found.name };
  }
  if (!inside.length) return { ...empty, inChannel };
  const byId = new Map(inside.map((c) => [c.id, c]));

  const fts = chatFtsQuery(query.terms);
  // Words were typed but none are searchable (only punctuation): nothing can match.
  if (query.terms.length && !fts) return { ...empty, inChannel };

  const binds: unknown[] = [u.orgId, JSON.stringify(inside.map((c) => c.id))];
  let author = "";
  if (query.from) {
    if (query.from.toLowerCase() === "me") {
      binds.push(u.userId);
      author = ` AND m.author_user_id = ?${binds.length}`;
    } else {
      const pat = namePattern(query.from);
      if (!pat) return { ...empty, inChannel };
      binds.push(pat);
      author = ` AND lower(m.author_name) LIKE ?${binds.length}`;
    }
  }
  const scope = `m.org_id = ?1 AND m.channel_id IN (SELECT value FROM json_each(?2)) AND m.removed_at IS NULL${author}`;
  let sqlText: string;
  if (fts) {
    binds.push(fts);
    // Newest first: index numbers grow with time, and FTS5 walks its own rowids backwards cheaply.
    sqlText =
      `SELECT m.id, m.channel_id, m.seq, m.parent_id, m.author_name, m.created_at, snippet(chat_messages_fts, 0, char(2), char(3), '…', 16) AS snip ` +
      `FROM chat_messages_fts JOIN chat_search_keys k ON k.n = chat_messages_fts.rowid JOIN chat_messages m ON m.id = k.message_id ` +
      `WHERE chat_messages_fts MATCH ?${binds.length} AND ${scope} ORDER BY chat_messages_fts.rowid DESC LIMIT ${SEARCH_LIMIT + 1}`;
  } else {
    // Only filters (e.g. from:@sam in:#main-chat): that person's latest words there.
    sqlText =
      `SELECT m.id, m.channel_id, m.seq, m.parent_id, m.author_name, m.created_at, substr(m.body, 1, 160) AS snip FROM chat_messages m ` +
      `WHERE ${scope} AND m.body IS NOT NULL AND m.body <> '' ORDER BY m.created_at DESC LIMIT ${SEARCH_LIMIT + 1}`;
  }
  const { results } = await raw
    .prepare(sqlText)
    .bind(...binds)
    .all<Row>();
  const hits: ChatSearchHit[] = results.slice(0, SEARCH_LIMIT).flatMap((r) => {
    const c = byId.get(r.channel_id);
    if (!c || r.seq == null) return [];
    return [{ messageId: r.id, channelId: c.id, channelName: c.name, channelKind: c.kind, seq: r.seq, parentId: r.parent_id, authorName: r.author_name, createdAt: r.created_at, snippet: r.snip.replace(/\s+/g, " ").trim() }];
  });
  return { q, hits, more: results.length > SEARCH_LIMIT, inChannel, unknown: null };
}
