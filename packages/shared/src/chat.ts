/**
 * Chat (docs/adr/0024): a small WhatsApp-style board inside Roster. Channels are the Main chat
 * for everyone (open shifts, pickups and last-minute call-outs; once the org has Clients it
 * gives way to one home chat per Client, docs/adr/0035), an Announcements channel only
 * managers post in, one channel per Division, channels managers create for a topic (Tech
 * support, Group events), and direct messages between two people. Managers pin messages. Open Shifts can be posted as cards with a one-tap Pick up that
 * goes through the portal's normal pickup rules. No patient information (docs/adr/0004).
 * Pure types and rules shared by web, api and the future phone apps.
 */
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
  muted: z.boolean(),
  lastMessage: z.object({ preview: z.string(), authorName: z.string(), at: z.string() }).nullable(),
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
});
export type ChatMessageView = z.infer<typeof ChatMessageView>;

export const ChatMessagesPage = z.object({
  /** Oldest first. */
  messages: z.array(ChatMessageView),
  /** Pass as ?before= to load older messages; null at the start of the channel. */
  before: z.string().nullable(),
});
export type ChatMessagesPage = z.infer<typeof ChatMessagesPage>;

export const ChatMessageInput = z
  .object({
    body: patientSafe(z.string().trim().max(CHAT_MESSAGE_MAX)).optional(),
    /** Post an Open Shift (or my Posted Shift) as a card. */
    shiftId: id.optional(),
  })
  .refine((v) => !!v.body || !!v.shiftId, { message: "Write a message or pick a shift." });
export type ChatMessageInput = z.infer<typeof ChatMessageInput>;

/** A channel a manager creates for a topic, e.g. "Tech support" or "Group events". */
export const ChatChannelInput = z.object({
  name: patientSafe(z.string().trim().min(1).max(40)),
  description: patientSafe(z.string().trim().max(140)).nullable().optional(),
  managersOnly: z.boolean().default(false),
  /** Keep the channel to one Client's people (docs/adr/0035). Empty = everyone. */
  clientId: z.string().min(1).nullable().optional(),
});
export type ChatChannelInput = z.infer<typeof ChatChannelInput>;
export const ChatPinInput = z.object({ pinned: z.boolean() });

export const ChatDirectInput = z.object({ userId: id });
export const ChatMuteInput = z.object({ muted: z.boolean() });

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
  if (body) return body.replace(/\s+/g, " ").slice(0, 120);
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
