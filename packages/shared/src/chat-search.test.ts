import { describe, expect, it } from "vitest";
import { chatFtsQuery, hasChatQuery, looseName, parseChatQuery, snippetParts, SNIPPET_END, SNIPPET_START } from "./chat-search";

describe("parseChatQuery", () => {
  it("reads words, phrases and filters", () => {
    expect(parseChatQuery('in:#main-chat from:@sam "running late" swap')).toEqual({ terms: ["running late", "swap"], inChannel: "main-chat", from: "sam" });
    expect(parseChatQuery('from:"Sam Rivera" in:"Main chat"')).toEqual({ terms: [], inChannel: "Main chat", from: "Sam Rivera" });
    expect(parseChatQuery("FROM:me hello")).toEqual({ terms: ["hello"], inChannel: null, from: "me" });
  });
  it("keeps an empty filter or other x:y as nothing / a word", () => {
    expect(parseChatQuery("in: from:@ 10:30")).toEqual({ terms: ["10:30"], inChannel: null, from: null });
    expect(hasChatQuery(parseChatQuery("  "))).toBe(false);
    expect(hasChatQuery(parseChatQuery("from:me"))).toBe(true);
  });
});

describe("chatFtsQuery", () => {
  it("makes word starts and phrases, and drops FTS syntax", () => {
    expect(chatFtsQuery(["swa", "running late"])).toBe('"swa"* "running late"*');
    expect(chatFtsQuery(['a"b*', "NEAR(x)", "-", "10:30"])).toBe('"a b"* "NEAR x"* "10 30"*');
    expect(chatFtsQuery(["***"])).toBe("");
  });
});

describe("helpers", () => {
  it("compares chat names loosely", () => {
    expect(looseName("#Main-Chat")).toBe(looseName("Main chat"));
    expect(looseName("José")).toBe("jose");
  });
  it("splits snippets", () => {
    expect(snippetParts(`can ${SNIPPET_START}swap${SNIPPET_END} Friday`)).toEqual([
      { text: "can ", match: false },
      { text: "swap", match: true },
      { text: " Friday", match: false },
    ]);
  });
});
