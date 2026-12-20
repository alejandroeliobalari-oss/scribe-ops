/**
 * Chat (docs/adr/0024): a small WhatsApp-style board inside Roster. Channels are the Main chat
 * for everyone (open shifts, pickups and last-minute call-outs; once the org has Clients it
 * gives way to one home chat per Client, docs/adr/0035), an Announcements channel only
 * managers post in, one channel per Division, channels managers create for a topic (Tech
 * support, Group events), and direct messages between two people. Managers pin messages. Open Shifts can be posted as cards with a one-tap Pick up that
 * goes through the portal's normal pickup rules. No patient information (docs/adr/0004).
 * Pure types and rules shared by web, api and the future phone apps.
 */
import { plainChat } from "./chat-format";
import { z } from "zod";
import { isManager, seesAllDivisions } from "./access";
import type { Role } from "./domain";
import { patientSafe } from "./patient-info";

const id = z.string().min(1);

export const CHAT_CHANNEL_KINDS = ["everyone", "announcements", "client", "division", "topic", "direct"] as const;
export const ChatChannelKind = z.enum(CHAT_CHANNEL_KINDS);
export type ChatChannelKind = z.infer<typeof ChatChannelKind>;

/** Longest message, in characters. */
export const CHAT_MESSAGE_MAX = 2000;
/** Messages per page when scrolling back. */
export const CHAT_PAGE_SIZE = 50;
/** A Scribe sees a Division's channel when they worked or are scheduled with its Providers within this many days back. */
export const CHAT_DIVISION_LOOKBACK_DAYS = 90;

export const ChatChannelView = z.object({
  id,
  kind: ChatChannelKind,
  name: z.string(),
  /** One line under the name, e.g. what the channel is for. */
  description: z.string().nullable(),
  divisionId: z.string().nullable(),
  /** A Client's home chat, or a topic channel kept to one Client (docs/adr/0035). */
  clientId: z.string().nullable(),
  /** Topic channels: only managers post (scribes read). */
  managersOnly: z.boolean(),
  pinned: z.number(),
  /** The other person, for a direct message. */
  other: z.object({ userId: id, name: z.string(), role: z.string() }).nullable(),
  canPost: z.boolean(),
  /** Managers can remove anyone's message in the channels they look after. */
  canModerate: z.boolean(),
  /** Unread messages from other people (capped at 99). */
  unread: z.number(),
  /** Alerts are snoozed right now (for a while, or "Always"). */
  muted: z.boolean(),
  /** When the snooze ends; null while not snoozed or snoozed "Always" (inbox #53). */
  snoozedUntil: z.string().nullable(),
  /** While snoozed, an @mention still alerts. */
  mentionsThrough: z.boolean(),
  lastMessage: z.object({ preview: z.string(), authorName: z.string(), at: z.string() }).nullable(),
  /** The newest message's running number (docs/adr/0060). */
  lastSeq: z.number(),
  /** I've read up to this message number; the "New" line goes after it. */
  lastReadSeq: z.number(),
});
export type ChatChannelView = z.infer<typeof ChatChannelView>;

/** Where an Open Shift card stands for the person looking at it. */
export const ChatShiftState = z.enum(["open", "posted", "filled", "cancelled", "started"]);
export type ChatShiftState = z.infer<typeof ChatShiftState>;

export const ChatShiftCard = z.object({
  id,
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  state: ChatShiftState,
  fillMode: z.enum(["request", "first_claim"]),
  incentiveCents: z.number().nullable(),
  precharted: z.boolean(),
  /** Set when a Scribe posted their own Shift for someone to take. */
  postedByName: z.string().nullable(),
  /** The viewer is the Scribe on this Shift. */
  mine: z.boolean(),
});
export type ChatShiftCard = z.infer<typeof ChatShiftCard>;

/**
 * Reactions (docs/adr/0061): a short, fixed set, so every phone shows the same picture and nothing
 * can be smuggled in as an "emoji". The first QUICK ones show one tap away.
 */
export const CHAT_REACTIONS = ["👍", "❤️", "😂", "🎉", "🙏", "👀", "✅", "🙌", "😮", "😢", "🔥", "💯", "👏", "🤔", "👌", "☕"] as const;
export const CHAT_QUICK_REACTIONS = 6;
/** Different reactions one message can have. */
export const CHAT_REACTIONS_PER_MESSAGE = 12;
/** How many reactor ids a reaction carries; past this, only the count. */
export const CHAT_REACTION_IDS = 40;
export const ChatReactionEmoji = z.enum(CHAT_REACTIONS);
export const ChatReaction = z.object({
  emoji: z.string(),
  count: z.number(),
  /** Who reacted, first CHAT_REACTION_IDS of them, oldest first. */
  userIds: z.array(z.string()),
  /** Their names (first 10), for "Sam and Taylor reacted". */
  names: z.array(z.string()),
  /** I'm one of them. */
  mine: z.boolean(),
});
export type ChatReaction = z.infer<typeof ChatReaction>;
export const ChatReactInput = z.object({ emoji: ChatReactionEmoji, on: z.boolean() });
export type ChatReactInput = z.infer<typeof ChatReactInput>;

export const ChatMessageView = z.object({
  id,
  channelId: id,
  authorUserId: z.string().nullable(),
  authorName: z.string(),
  authorRole: z.enum(["manager", "scribe", "system"]),
  mine: z.boolean(),
  /** Null when the message was removed, or for a card with no words. */
  body: z.string().nullable(),
  shift: ChatShiftCard.nullable(),
  createdAt: z.string(),
  pinnedAt: z.string().nullable(),
  /** "author" or "manager" when removed. */
  removedBy: z.enum(["author", "manager"]).nullable(),
  /** Running number in the channel (docs/adr/0060); 0 only for a message still being sent. */
  seq: z.number(),
  /** The sender's own key for this send, so their screen can swap its "Sending" copy for this one. */
  sendKey: z.string().nullable(),
  /** A reply in a thread: the message it answers (docs/adr/0061). Null for messages in the channel itself. */
  parentId: z.string().nullable(),
  /** Replies in this message's thread, and when the last one came. */
  replyCount: z.number(),
  lastReplyAt: z.string().nullable(),
  /** Set when the author changed the words; the old words are not kept. */
  editedAt: z.string().nullable(),
  reactions: z.array(ChatReaction),
  /** I saved it for later (docs/adr/0063). Always false in a live push: each reader works it out. */
  saved: z.boolean().optional(),
});
export type ChatMessageView = z.infer<typeof ChatMessageView>;

export const ChatMessagesPage = z.object({
  /** Oldest first. */
  messages: z.array(ChatMessageView),
  /** Pass as ?before= to load older messages; null at the start of the channel. */
  before: z.string().nullable(),
  /** With ?after=: more new messages than one page, so reload the newest page instead. */
  more: z.boolean().optional(),
});
export type ChatMessagesPage = z.infer<typeof ChatMessagesPage>;

export const ChatMessageInput = z
  .object({
    body: patientSafe(z.string().trim().max(CHAT_MESSAGE_MAX)).optional(),
    /** Post an Open Shift (or my Posted Shift) as a card. */
    shiftId: id.optional(),
    /** Made on the device for this send (docs/adr/0060): sending again with the same key returns the first copy. */
    sendKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
    /** Reply in this message's thread (docs/adr/0061). Words only: no shift cards in threads. */
    parentId: id.optional(),
  })
  .refine((v) => !!v.body || !!v.shiftId, { message: "Write a message or pick a shift." })
  .refine((v) => !(v.parentId && v.shiftId), { message: "Shifts can't be shared in a thread." });
export type ChatMessageInput = z.infer<typeof ChatMessageInput>;

/** A channel a manager creates for a topic, e.g. "Tech support" or "Group events". */
/** Change the words of my own message. */
export const ChatEditInput = z.object({ body: patientSafe(z.string().trim().min(1).max(CHAT_MESSAGE_MAX)) });
export type ChatEditInput = z.infer<typeof ChatEditInput>;

/** A thread I follow (I started it, replied, or was mentioned in it), for the Threads view. */
export const ChatThreadView = z.object({
  root: ChatMessageView,
  channelId: id,
  channelName: z.string(),
  channelKind: ChatChannelKind,
  /** Replies by others since I last read the thread (capped at 99). */
  unread: z.number(),
  /** The newest replies, oldest first (at most 2). */
  latest: z.array(ChatMessageView),
});
export type ChatThreadView = z.infer<typeof ChatThreadView>;

/** A thread with all its replies, oldest first. */
export const ChatThreadPage = z.object({
  root: ChatMessageView,
  replies: z.array(ChatMessageView),
  /** I follow it: replies alert me and it is in my Threads view. */
  following: z.boolean(),
  /** I'd read replies up to this number when it was loaded; the New line goes after it. */
  lastReadSeq: z.number(),
});
export type ChatThreadPage = z.infer<typeof ChatThreadPage>;

/** A chat message that @mentioned me, for the Mentions view. */
export const ChatMentionView = z.object({
  id,
  at: z.string(),
  byName: z.string(),
  channelId: id,
  channelName: z.string(),
  channelKind: ChatChannelKind,
  /** Set when the mention was in a thread reply. */
  threadId: z.string().nullable(),
  /** The message as it is now (null when it was removed). */
  excerpt: z.string().nullable(),
});
export type ChatMentionView = z.infer<typeof ChatMentionView>;

/** Follow or stop following a thread. */
export const ChatFollowInput = z.object({ following: z.boolean() });

/**
 * "@channel" (or "@here") from a manager alerts everyone who reads the channel, even with the
 * chat snoozed, unless they turned "Still alert me when @mentioned" off (docs/adr/0061).
 */
export function mentionsChannel(body: string | null | undefined): boolean {
  return !!body && /(^|[^\w@.])@(channel|here)\b/i.test(body);
}

export const ChatChannelInput = z.object({
  name: patientSafe(z.string().trim().min(1).max(40)),
  description: patientSafe(z.string().trim().max(140)).nullable().optional(),
  managersOnly: z.boolean().default(false),
  /** Keep the channel to one Client's people (docs/adr/0035). Empty = everyone. */
  clientId: z.string().min(1).nullable().optional(),
});
export type ChatChannelInput = z.infer<typeof ChatChannelInput>;
export const ChatPinInput = z.object({ pinned: z.boolean() });
/** Read up to a message number; without one, up to the newest (docs/adr/0060). */
export const ChatReadInput = z.object({ seq: z.number().int().min(0).optional() });
/** Mark as unread from this message on. */
export const ChatUnreadInput = z.object({ seq: z.number().int().min(1) });

export const ChatDirectInput = z.object({ userId: id });

// ---- Drafts, saved messages, sent (docs/adr/0063) --------------------------------------------

/** Save a half-written message for my other devices; an empty body removes it. Checked for patient information like a message. */
export const ChatDraftInput = z.object({ body: patientSafe(z.string().max(CHAT_MESSAGE_MAX)) });
export type ChatDraftInput = z.infer<typeof ChatDraftInput>;
export const ChatSaveInput = z.object({ saved: z.boolean() });

export interface ChatDraftView {
  channelId: string;
  body: string;
  updatedAt: string;
}

/** Enough of a channel to name it beside a saved or sent message. */
export interface ChatPlace {
  id: string;
  name: string;
  kind: ChatChannelKind;
}

export interface ChatSavedItem {
  message: ChatMessageView;
  channel: ChatPlace;
  savedAt: string;
}

export interface ChatSentPage {
  items: { message: ChatMessageView; channel: ChatPlace }[];
  /** Pass as ?before= for older ones; null at the end. */
  before: string | null;
}
/** How long to snooze a chat's alerts (inbox #53). "off" turns alerts back on. */
export const CHAT_SNOOZES = ["1h", "8h", "24h", "always", "off"] as const;
export const ChatSnooze = z.enum(CHAT_SNOOZES);
export type ChatSnooze = z.infer<typeof ChatSnooze>;
const SNOOZE_HOURS: Record<"1h" | "8h" | "24h", number> = { "1h": 1, "8h": 8, "24h": 24 };

/**
 * Snooze a chat: { snooze, mentions? }. The older { muted } form still works (true = "always").
 * mentions: whether an @mention still alerts while snoozed (default: keep what it was, else on).
 */
export const ChatMuteInput = z
  .object({ muted: z.boolean().optional(), snooze: ChatSnooze.optional(), mentions: z.boolean().optional() })
  .refine((v) => v.muted !== undefined || v.snooze !== undefined || v.mentions !== undefined, "Nothing to change");
export type ChatMuteInput = z.infer<typeof ChatMuteInput>;

/** Snooze every chat at once (inbox #53). Chats snoozed "Always" stay that way; "off" ends timed snoozes only. */
export const ChatSnoozeAllInput = z.object({ snooze: z.enum(["1h", "8h", "24h", "off"]) });
export type ChatSnoozeAllInput = z.infer<typeof ChatSnoozeAllInput>;

/** The stored snooze for a choice: { muted, snoozedUntil }. */
export function snoozeFields(snooze: ChatSnooze, now: Date = new Date()): { muted: boolean; snoozedUntil: string | null } {
  if (snooze === "always") return { muted: true, snoozedUntil: null };
  if (snooze === "off") return { muted: false, snoozedUntil: null };
  return { muted: false, snoozedUntil: new Date(now.getTime() + SNOOZE_HOURS[snooze] * 3_600_000).toISOString() };
}

/** Is a chat snoozed at this moment? A snooze that has run out counts as off. */
export function isSnoozed(r: { muted: boolean; snoozedUntil: string | null } | undefined, now: Date = new Date()): boolean {
  if (!r) return false;
  return r.muted || (!!r.snoozedUntil && r.snoozedUntil > now.toISOString());
}

/** Someone the user can start a direct message with. */
export const ChatPerson = z.object({ userId: id, name: z.string(), role: z.string() });
export type ChatPerson = z.infer<typeof ChatPerson>;

/** A Shift the user may post as a card in a channel. */
export const ChatShareableShift = z.object({
  id,
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  posted: z.boolean(),
});
export type ChatShareableShift = z.infer<typeof ChatShareableShift>;

/** Who may do what in a channel. Pure, so it is easy to test. */
export interface ChatAccessInput {
  kind: ChatChannelKind;
  divisionId: string | null;
  role: Role;
  /** A Chief Scribe's Divisions, or the Divisions a Scribe works in. Ignored for senior roles. */
  divisionIds: readonly string[];
  /** For direct messages: the user is one of the two people. */
  member: boolean;
  /** Topic channels where only managers post. */
  managersOnly?: boolean;
  /** Client home chats and Client topic channels (docs/adr/0035). */
  clientId?: string | null;
  /** The Clients the user sees; defaults to "all". */
  clientScope?: "all" | readonly string[];
}

export function chatAccess(a: ChatAccessInput): { read: boolean; post: boolean; moderate: boolean } {
  const manager = isManager(a.role);
  // The client wall (docs/adr/0035): a channel kept to one Client is only for people in it.
  const scope = a.clientScope ?? "all";
  if (a.clientId && scope !== "all" && !scope.includes(a.clientId) && a.kind !== "direct") return { read: false, post: false, moderate: false };
  switch (a.kind) {
    case "client":
      return { read: true, post: true, moderate: manager };
    case "everyone":
      return { read: true, post: true, moderate: manager };
    case "announcements":
      return { read: true, post: manager, moderate: manager };
    case "topic":
      return { read: true, post: manager || !a.managersOnly, moderate: manager };
    case "division": {
      const inIt = seesAllDivisions(a.role) || (!!a.divisionId && a.divisionIds.includes(a.divisionId));
      return { read: inIt, post: inIt, moderate: inIt && manager };
    }
    case "direct":
      return { read: a.member, post: a.member, moderate: false };
  }
}

/** Key that makes one direct channel per pair of people. */
export function directKey(a: string, b: string): string {
  return [a, b].sort().join(":");
}

/** The one-line preview of a message in the channel list. */
export function chatPreview(body: string | null, hasShift: boolean): string {
  // Formatting marks (docs/adr/0063) are left out: the list shows the words.
  if (body) return plainChat(body).replace(/\s+/g, " ").trim().slice(0, 120);
  return hasShift ? "Open shift" : "";
}

/** Channels in the order the list shows them: Announcements, Main or Client home chats, Divisions A-Z, topic channels A-Z, then direct messages newest first. */
export function sortChannels<T extends Pick<ChatChannelView, "kind" | "name" | "lastMessage">>(list: T[]): T[] {
  const rank: Record<ChatChannelKind, number> = { announcements: 0, everyone: 1, client: 1, division: 2, topic: 3, direct: 4 };
  return [...list].sort((x, y) => {
    if (rank[x.kind] !== rank[y.kind]) return rank[x.kind] - rank[y.kind];
    if (x.kind === "direct") return (y.lastMessage?.at ?? "").localeCompare(x.lastMessage?.at ?? "");
    return x.name.localeCompare(y.name);
  });
}
