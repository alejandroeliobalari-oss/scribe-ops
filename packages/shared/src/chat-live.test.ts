import { describe, expect, it } from "vitest";
import { readChatSocket, readChatSocketSend } from "./chat-live";

const m = { id: "chm_1", channelId: "chc_1", seq: 4, body: "hi" };

describe("readChatSocket", () => {
  it("reads each kind", () => {
    expect(readChatSocket({ t: "chat.msg", ch: "chc_1", m })).toEqual({ t: "chat.msg", ch: "chc_1", m });
    expect(readChatSocket({ t: "chat.ch", ch: "chc_1" })).toEqual({ t: "chat.ch", ch: "chc_1" });
    expect(readChatSocket({ t: "typing", ch: "chc_1", u: "usr_1", n: "Sam" })).toEqual({ t: "typing", ch: "chc_1", u: "usr_1", n: "Sam" });
    expect(readChatSocket({ t: "presence", u: "usr_1", on: false })).toEqual({ t: "presence", u: "usr_1", on: false });
    expect(readChatSocket({ t: "presence.all", ids: ["usr_1", 3, ""] })).toEqual({ t: "presence.all", ids: ["usr_1"] });
  });

  it("refuses LiveEvents, junk and a message for another channel", () => {
    for (const x of [null, "pong", [], { entity: "chat", id: "x", op: "update", at: "x" }, { t: "chat.msg", ch: "chc_2", m }, { t: "chat.msg", ch: "chc_1", m: { ...m, seq: "4" } }, { t: "typing", ch: "chc_1" }, { t: "nope" }]) {
      expect(readChatSocket(x)).toBeNull();
    }
  });

  it("accepts only typing from a client", () => {
    expect(readChatSocketSend({ t: "typing", ch: "chc_1" })).toEqual({ t: "typing", ch: "chc_1" });
    expect(readChatSocketSend({ t: "chat.msg", ch: "chc_1", m })).toBeNull();
    expect(readChatSocketSend({ t: "typing", ch: "" })).toBeNull();
  });
});
