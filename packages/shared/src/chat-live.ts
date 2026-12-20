/**
 * Chat over the live socket (docs/adr/0060). The org's LiveHub sends a new message itself, and
 * only to the people who can read its channel; typing and online status pass through it in
 * memory and are never stored. Kept free of zod: the web app's start-up code reads these
 * (docs/performance.md).
 */
import type { ChatMessageView, ChatReaction } from "./chat";

/** A thread's root after a reply (docs/adr/0061): its new counts and who follows it (first 50). */
export interface ChatRootUpdate {
  id: string;
  replyCount: number;
  lastReplyAt: string;
  followers: string[];
}

/**
 * What changed in a message already sent (docs/adr/0061): edited words, reactions, a removal.
 * Only the fields given change. Reactions come with their reactor ids; each screen works out `mine`.
 */
export interface ChatMessagePatch {
  body?: string | null;
  editedAt?: string | null;
  removedBy?: "author" | "manager" | null;
  reactions?: Omit<ChatReaction, "mine">[];
}

export type ChatSocketMessage =
  /** A new message, sent only to the channel's readers. `mine` is always false: the client works it out. A thread reply carries its root's new counts. */
  | { t: "chat.msg"; ch: string; m: ChatMessageView; root?: ChatRootUpdate }
  /** A message changed (docs/adr/0061). */
  | { t: "chat.upd"; ch: string; id: string; p: ChatMessagePatch }
  /** Something else changed in a channel (a pin, a removal, a shift card): refetch it. */
  | { t: "chat.ch"; ch: string }
  /** Someone is typing in a channel I read. */
  | { t: "typing"; ch: string; u: string; n: string }
  /** Someone came online (their first open screen) or went offline (their last one closed). */
  | { t: "presence"; u: string; on: boolean }
  /** Who is online, sent once when my socket opens. */
  | { t: "presence.all"; ids: string[] };

/** What a client may send on the socket besides "ping". */
export type ChatSocketSend = { t: "typing"; ch: string };

/** A client says it's typing at most this often while you keep typing. */
export const TYPING_EVERY_MS = 3000;
/** "is typing" goes away this long after the last signal. */
export const TYPING_SHOWN_MS = 6000;

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 200;

/** Null when the socket message isn't one of these (a LiveEvent, "pong", or junk). */
export function readChatSocket(x: unknown): ChatSocketMessage | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const v = x as Record<string, unknown>;
  switch (v.t) {
    case "chat.msg": {
      const m = v.m as Record<string, unknown> | null;
      if (!(str(v.ch) && m && typeof m === "object" && str(m.id) && m.channelId === v.ch && typeof m.seq === "number")) return null;
      const r = v.root as Record<string, unknown> | undefined;
      const root =
        r && typeof r === "object" && str(r.id) && typeof r.replyCount === "number" && typeof r.lastReplyAt === "string" && Array.isArray(r.followers)
          ? { id: r.id, replyCount: r.replyCount, lastReplyAt: r.lastReplyAt, followers: r.followers.filter(str).slice(0, 50) }
          : undefined;
      return { t: "chat.msg", ch: v.ch, m: m as unknown as ChatMessageView, ...(root ? { root } : {}) };
    }
    case "chat.upd": {
      const p = v.p as Record<string, unknown> | null;
      if (!str(v.ch) || !str(v.id) || !p || typeof p !== "object" || Array.isArray(p)) return null;
      const out: ChatMessagePatch = {};
      if (p.body === null || typeof p.body === "string") out.body = p.body as string | null;
      if (p.editedAt === null || typeof p.editedAt === "string") out.editedAt = p.editedAt as string | null;
      if (p.removedBy === null || p.removedBy === "author" || p.removedBy === "manager") out.removedBy = p.removedBy as ChatMessagePatch["removedBy"];
      if (Array.isArray(p.reactions)) {
        out.reactions = p.reactions
          .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && typeof (x as Record<string, unknown>).emoji === "string" && typeof (x as Record<string, unknown>).count === "number")
          .slice(0, 20)
          .map((x) => ({
            emoji: String(x.emoji).slice(0, 16),
            count: Number(x.count),
            userIds: Array.isArray(x.userIds) ? x.userIds.filter(str).slice(0, 50) : [],
            names: Array.isArray(x.names) ? x.names.filter((n): n is string => typeof n === "string").slice(0, 10) : [],
          }));
      }
      return { t: "chat.upd", ch: v.ch, id: v.id, p: out };
    }
    case "chat.ch":
      return str(v.ch) ? { t: "chat.ch", ch: v.ch } : null;
    case "typing":
      return str(v.ch) && str(v.u) && typeof v.n === "string" ? { t: "typing", ch: v.ch, u: v.u, n: v.n.slice(0, 80) } : null;
    case "presence":
      return str(v.u) && typeof v.on === "boolean" ? { t: "presence", u: v.u, on: v.on } : null;
    case "presence.all":
      return Array.isArray(v.ids) ? { t: "presence.all", ids: v.ids.filter(str).slice(0, 5000) } : null;
    default:
      return null;
  }
}

/** What a client sent, as the hub accepts it; null for anything else. */
export function readChatSocketSend(x: unknown): ChatSocketSend | null {
  if (!x || typeof x !== "object") return null;
  const v = x as Record<string, unknown>;
  return v.t === "typing" && str(v.ch) ? { t: "typing", ch: v.ch } : null;
}
