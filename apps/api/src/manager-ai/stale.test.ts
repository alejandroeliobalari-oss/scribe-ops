import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { describe, expect, it } from "vitest";
import { nudgeText, ownersOf, type StaleCandidate } from "./stale";

const item = (over: Partial<StaleCandidate>): StaleCandidate => ({
  key: "pickup:srq_1",
  kind: "pickup",
  id: "srq_1",
  title: "Sam asked to pick up Dr. Lin, Mon Dec 21",
  link: "/open-shifts",
  createdAt: "2026-12-14T00:00:00Z",
  waited: "3 days",
  stage: 1,
  providerId: "prv_1",
  scribeId: "scr_1",
  ownerUserId: null,
  seniorsOnly: false,
  ...over,
});

const dir = {
  chiefsOfProvider: (id: string | null) => (id === "prv_1" ? ["usr_chief"] : []),
  chiefsOfScribe: (id: string | null) => (id === "scr_1" ? ["usr_home_chief"] : []),
  divisionsOfScribe: () => [],
  divisionOfProvider: () => null,
};

describe("stale nudges", () => {
  it("finds who decides each request", () => {
    expect(ownersOf(item({}), dir, new Set())).toEqual(["usr_chief"]);
    expect(ownersOf(item({ kind: "scribe_change" }), dir, new Set())).toEqual(["usr_home_chief"]);
    expect(ownersOf(item({ kind: "task", ownerUserId: "usr_maker" }), dir, new Set(["usr_maker"]))).toEqual(["usr_maker"]);
    // A removed maker: the Division's chiefs instead.
    expect(ownersOf(item({ kind: "task", ownerUserId: "usr_gone" }), dir, new Set())).toEqual(["usr_chief"]);
    // Overtime: senior roles only.
    expect(ownersOf(item({ kind: "overtime", seniorsOnly: true }), dir, new Set())).toEqual([]);
  });
  it("sends one short notification for many items", () => {
    const many = Array.from({ length: 5 }, (_, i) => item({ title: `Request ${i + 1}` }));
    expect(nudgeText(many, false)).toEqual({
      title: "5 requests are waiting for you",
      body: "Pickup request: Request 1 (3 days); Pickup request: Request 2 (3 days); Pickup request: Request 3 (3 days) and 2 more.",
    });
    expect(nudgeText([item({})], true).title).toBe("1 request has waited over 4 days");
  });
});
