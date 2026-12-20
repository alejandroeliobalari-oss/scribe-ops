/**
 * Chat message search (docs/adr/0062). One box takes plain words plus two filters, like the chat
 * apps people already know:
 *   shift swap                    messages with both words (word starts count: "swa" finds "swap")
 *   in:#main-chat swap            only in that chat (name with or without #, spaces as - or quoted)
 *   from:@sam swap / from:me      only from that person
 *   "running late"                those words together
 * The server turns the words into a full-text query (SQLite FTS5) and only ever looks in chats
 * the person can open.
 */
import { z } from "zod";

export interface ChatQuery {
  /** Plain words and "quoted phrases", in order. */
  terms: string[];
  /** in:#channel, as typed (without #). */
  inChannel: string | null;
  /** from:@person, as typed (without @); "me" for yourself. */
  from: string | null;
}

/** Splits the box's text into words, filters and phrases. Unknown "x:y" words stay as words. */
export function parseChatQuery(raw: string): ChatQuery {
  const out: ChatQuery = { terms: [], inChannel: null, from: null };
  const re = /(in|from):(?:"([^"]*)"?|(\S*))|"([^"]*)"?|(\S+)/gi;
  for (const m of raw.slice(0, 200).matchAll(re)) {
    const key = m[1]?.toLowerCase();
    if (key) {
      const value = (m[2] ?? m[3] ?? "").replace(key === "in" ? /^#/ : /^@/, "").trim();
      if (!value) continue;
      if (key === "in") out.inChannel = value;
      else out.from = value;
      continue;
    }
    const word = (m[4] ?? m[5] ?? "").trim();
    if (word) out.terms.push(word);
  }
  out.terms = out.terms.slice(0, 8);
  return out;
}

/** True when there is something to search for: a word, or a filter on its own. */
export const hasChatQuery = (q: ChatQuery) => q.terms.length > 0 || !!q.inChannel || !!q.from;

/**
 * The FTS5 MATCH text for the words: every word must appear, each as a word start (prefix), and
 * phrases as phrases (the last word of each may be cut short). Characters FTS5 treats as syntax are dropped, so typing can't break the query.
 * Empty when nothing searchable is left.
 */
export function chatFtsQuery(terms: string[]): string {
  const parts: string[] = [];
  for (const t of terms) {
    const clean = t.replace(/["*^:(){}[\]+\-]/g, " ").replace(/\s+/g, " ").trim();
    if (!clean) continue;
    // The last word may be cut short: "swa" finds "swap", "running la" finds "running late".
    parts.push(`"${clean}"*`);
  }
  return parts.join(" ");
}

/** Chat names compared loosely: "#main-chat", "Main chat" and "mainchat" are the same. */
export const looseName = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** In a snippet, the matched words sit between these two characters (never typed by people). */
export const SNIPPET_START = "\u0002";
export const SNIPPET_END = "\u0003";

export const ChatSearchHit = z.object({
  messageId: z.string(),
  channelId: z.string(),
  channelName: z.string(),
  channelKind: z.string(),
  /** The message's number in its chat, to open the chat right there. */
  seq: z.number(),
  /** A thread reply: the thread's first message, to open the thread (docs/adr/0061). */
  parentId: z.string().nullable().optional(),
  authorName: z.string(),
  createdAt: z.string(),
  /** Part of the message around the match, the matched words wrapped in SNIPPET_START/END. */
  snippet: z.string(),
});
export type ChatSearchHit = z.infer<typeof ChatSearchHit>;

export interface ChatSearchResults {
  q: string;
  hits: ChatSearchHit[];
  /** More messages matched than shown. */
  more: boolean;
  /** The chat an in: filter named, when it matched one (null when it matched none). */
  inChannel: { id: string; name: string } | null;
  /** The in: filter didn't match any chat I can open, so nothing could be found. */
  unknown: "in" | null;
}

/** Splits a snippet into plain and matched pieces, for showing it with the matches marked. */
export function snippetParts(snippet: string): { text: string; match: boolean }[] {
  const out: { text: string; match: boolean }[] = [];
  let match = false;
  let buf = "";
  for (const ch of snippet) {
    if (ch === SNIPPET_START || ch === SNIPPET_END) {
      if (buf) out.push({ text: buf, match });
      buf = "";
      match = ch === SNIPPET_START;
    } else buf += ch;
  }
  if (buf) out.push({ text: buf, match });
  return out;
}
