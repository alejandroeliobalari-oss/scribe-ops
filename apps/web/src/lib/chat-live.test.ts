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
  parentId: null,
  replyCount: 0,
  lastReplyAt: null,
  editedAt: null,
  reactions: [],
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

describe("threads, reactions and edits on the live socket (docs/adr/0061)", () => {
  const root = (qc: QueryClient) => (qc.getQueryData(["chat", "messages", "chc_1"]) as { pages: { messages: ChatMessageView[] }[] }).pages[0]!.messages.find((m) => m.id === "chm_2")!;

  it("puts a reply in its thread, not the channel, and counts it on its root once", () => {
    const qc = setup();
    qc.setQueryData(["chat", "thread", "chm_2"], { root: msg(2), replies: [], following: true, lastReadSeq: 0 });
    const reply = msg(3, { parentId: "chm_2", body: "r1" });
    const rootInfo = { id: "chm_2", replyCount: 1, lastReplyAt: reply.createdAt, followers: ["usr_me", "usr_sam"] };
    handleChatSocket(qc, { t: "chat.msg", ch: "chc_1", m: reply, root: rootInfo }, "usr_me");
    handleChatSocket(qc, { t: "chat.msg", ch: "chc_1", m: reply, root: rootInfo }, "usr_me");
    expect(bodies(qc)).toEqual(["m1", "m2"]);
    expect(root(qc)).toMatchObject({ replyCount: 1, lastReplyAt: reply.createdAt });
    expect((qc.getQueryData(["chat", "thread", "chm_2"]) as { replies: ChatMessageView[] }).replies.map((r) => r.body)).toEqual(["r1"]);
    // Not unread in the channel, but the channel's number moves on (so the next one isn't a "gap").
    expect(listed(qc)).toMatchObject({ unread: 0, lastSeq: 3 });
  });

  it("counts a new reply in my Threads view when I follow the thread", () => {
    const qc = setup();
    qc.setQueryData(["chat", "threads"], { threads: [{ root: msg(2), channelId: "chc_1", channelName: "Main", channelKind: "everyone", unread: 0, latest: [] }], unreadThreads: 0 });
    const reply = msg(5, { parentId: "chm_2", body: "hi" });
    handleChatSocket(qc, { t: "chat.msg", ch: "chc_1", m: reply, root: { id: "chm_2", replyCount: 1, lastReplyAt: reply.createdAt, followers: ["usr_me"] } }, "usr_me");
    expect(qc.getQueryData(["chat", "threads"])).toMatchObject({ unreadThreads: 1, threads: [{ unread: 1, latest: [{ body: "hi" }] }] });
  });

  it("applies edits, reactions and removals as patches, working out which reactions are mine", () => {
    const qc = setup();
    handleChatSocket(qc, { t: "chat.upd", ch: "chc_1", id: "chm_2", p: { body: "m2 fixed", editedAt: "2026-12-19T10:00:00Z" } }, "usr_me");
    expect(root(qc)).toMatchObject({ body: "m2 fixed", editedAt: "2026-12-19T10:00:00Z" });
    handleChatSocket(qc, { t: "chat.upd", ch: "chc_1", id: "chm_2", p: { reactions: [{ emoji: "👍", count: 2, userIds: ["usr_me", "usr_sam"], names: ["Me", "Sam"] }] } }, "usr_me");
    expect(root(qc).reactions).toEqual([{ emoji: "👍", count: 2, userIds: ["usr_me", "usr_sam"], names: ["Me", "Sam"], mine: true }]);
    handleChatSocket(qc, { t: "chat.upd", ch: "chc_1", id: "chm_2", p: { body: null, removedBy: "author", reactions: [] } }, "usr_me");
    expect(root(qc)).toMatchObject({ body: null, removedBy: "author", reactions: [] });
  });
});
