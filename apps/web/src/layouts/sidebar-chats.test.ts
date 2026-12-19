import { describe, expect, it } from "vitest";
import type { ChatChannelView } from "@scribe-ops/shared";
import { CHANNELS_SHOWN, sidebarChats } from "./sidebar-chats";

const chat = (id: string, kind: ChatChannelView["kind"], unread = 0, muted = false): ChatChannelView => ({
  id, kind, name: id, description: null, divisionId: null, clientId: null, managersOnly: false, pinned: 0, other: null,
  canPost: true, canModerate: false, unread, muted, snoozedUntil: null, mentionsThrough: false, lastSeq: unread, lastReadSeq: 0,
  lastMessage: { preview: "hi", authorName: "A", at: `2026-12-19T0${id.length % 9}:00:00Z` },
});

describe("sidebar chats (B4)", () => {
  const rooms = ["a", "b", "c", "d", "e", "f"].map((n) => chat(`room-${n}`, "topic"));
  it("lists a few quiet channels, every unread one, and DMs only when unread or open", () => {
    const list = sidebarChats([...rooms, chat("room-z", "topic", 2), chat("dm-quiet", "direct"), chat("dm-new", "direct", 1)], null).map((c) => c.id);
    expect(list).toContain("room-z");
    expect(list).toContain("dm-new");
    expect(list).not.toContain("dm-quiet");
    expect(list.filter((id) => id.startsWith("room-")).length).toBe(CHANNELS_SHOWN + 1);
  });
  it("keeps the open chat listed, and a snoozed chat counts as quiet", () => {
    const list = sidebarChats([...rooms, chat("dm-open", "direct"), chat("dm-muted", "direct", 3, true)], "dm-open").map((c) => c.id);
    expect(list).toContain("dm-open");
    expect(list).not.toContain("dm-muted");
  });
});
