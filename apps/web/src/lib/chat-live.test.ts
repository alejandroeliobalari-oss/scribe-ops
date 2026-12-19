import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { ChatChannelView, ChatMessageView } from "@scribe-ops/shared";
import { addMessage, handleChatSocket, setOpenChannel } from "./chat-live";

const msg = (seq: number, over: Partial<ChatMessageView> = {}): ChatMessageView => ({
  id: `chm_${seq}`,
  channelId: "chc_1",
  authorUserId: "usr_sam",
  authorName: "Sam",
  authorRole: "scribe",
  mine: false,
  body: `m${seq}`,
  shift: null,
  createdAt: new Date(2026, 11, 19, 9, seq).toISOString(),
  pinnedAt: null,
  removedBy: null,
  seq,
  sendKey: null,
  ...over,
});
const channel = { id: "chc_1", unread: 0, lastSeq: 2, lastReadSeq: 2, lastMessage: null } as unknown as ChatChannelView;

function setup() {
  const qc = new QueryClient();
  qc.setQueryData(["chat", "messages", "chc_1"], { pages: [{ messages: [msg(1), msg(2)], before: null }], pageParams: [""] });
  qc.setQueryData(["chat", "channels"], [channel]);
  return qc;
}
const bodies = (qc: QueryClient) => (qc.getQueryData(["chat", "messages", "chc_1"]) as { pages: { messages: ChatMessageView[] }[] }).pages[0]!.messages.map((m) => m.body);
const listed = (qc: QueryClient) => (qc.getQueryData(["chat", "channels"]) as ChatChannelView[])[0]!;

describe("chat on the live socket (docs/adr/0060)", () => {
  it("adds a live message once, and counts it unread when the chat isn't open", () => {
    const qc = setup();
    handleChatSocket(qc, { t: "chat.msg", ch: "chc_1", m: msg(3) }, "usr_me");
    handleChatSocket(qc, { t: "chat.msg", ch: "chc_1", m: msg(3) }, "usr_me");
    expect(bodies(qc)).toEqual(["m1", "m2", "m3"]);
    expect(listed(qc)).toMatchObject({ unread: 1, lastSeq: 3, lastMessage: { preview: "m3", authorName: "Sam" } });
  });

  it("doesn't count my own messages, or the chat I'm looking at", () => {
    const qc = setup();
    handleChatSocket(qc, { t: "chat.msg", ch: "chc_1", m: msg(3, { authorUserId: "usr_me" }) }, "usr_me");
    expect(listed(qc)).toMatchObject({ unread: 0, lastReadSeq: 3 });
    setOpenChannel("chc_1");
    handleChatSocket(qc, { t: "chat.msg", ch: "chc_1", m: msg(4) }, "usr_me");
    setOpenChannel(null);
    expect(listed(qc).unread).toBe(0);
  });

  it("keeps messages in number order when the server's copy of my send lands after a live one", () => {
    const qc = setup();
    addMessage(qc, msg(4), true);
    addMessage(qc, msg(3, { authorUserId: "usr_me", mine: true }));
    expect(bodies(qc)).toEqual(["m1", "m2", "m3", "m4"]);
  });
});
