/**
 * Chat over the live socket (docs/adr/0060). The org's LiveHub sends a new message itself, and
 * only to the people who can read its channel; typing and online status pass through it in
 * memory and are never stored. Kept free of zod: the web app's start-up code reads these
 * (docs/performance.md).
 */
import type { ChatMessageView } from "./chat";

export type ChatSocketMessage =
  /** A new message, sent only to the channel's readers. `mine` is always false: the client works it out. */
  | { t: "chat.msg"; ch: string; m: ChatMessageView }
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
      return str(v.ch) && m && typeof m === "object" && str(m.id) && m.channelId === v.ch && typeof m.seq === "number" ? { t: "chat.msg", ch: v.ch, m: m as unknown as ChatMessageView } : null;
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
