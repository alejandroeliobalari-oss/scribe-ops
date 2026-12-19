import { describe, expect, it } from "vitest";
import { onlineIds, othersOf, parseChannelList, pick, readTag } from "./rooms";

const s = (ws: string, u: string | null) => ({ ws, tag: u ? { u, n: u.toUpperCase() } : null });

describe("live rooms (docs/adr/0060)", () => {
  const all = [s("a1", "ann"), s("a2", "ann"), s("b1", "bo"), s("old", null), s("c1", "cy")];

  it("sends only to the channel's readers, never to untagged sockets, and skips the sender", () => {
    expect(pick(all, new Set(["ann", "cy"]))).toEqual(["a1", "a2", "c1"]);
    expect(pick(all, new Set(["ann", "cy"]), "ann")).toEqual(["c1"]);
    expect(pick(all, new Set())).toEqual([]);
  });

  it("knows who's online and when someone's last screen closes", () => {
    expect(onlineIds(all)).toEqual(["ann", "bo", "cy"]);
    expect(othersOf(all, "ann", "a1")).toBe(1);
    expect(othersOf(all, "bo", "b1")).toBe(0);
  });

  it("reads tags and channel lists defensively", () => {
    expect(readTag({ u: "ann", n: "Ann" })).toEqual({ u: "ann", n: "Ann" });
    expect(readTag(null)).toBeNull();
    expect(readTag({ u: 1 })).toBeNull();
    expect(parseChannelList("chc_1, chc_2,,chc_1,bad id,<x>")).toEqual(["chc_1", "chc_2"]);
    expect(parseChannelList(null)).toEqual([]);
  });
});
