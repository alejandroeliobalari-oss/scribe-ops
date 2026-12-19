import { describe, expect, it, vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { ruleSentence } from "@scribe-ops/shared";
import { plan, type RuleMatch } from "./rules";

const m = (key: string): RuleMatch => ({ key, title: key, link: "/", scribeId: key, shiftId: null });

describe("automation rules", () => {
  it("records what already matches on the first run, without acting", () => {
    const p = plan([m("scr_1"), m("scr_2")], new Set(), "scribe_on_probation", false);
    expect(p.act).toEqual([]);
    expect(p.record.map((x) => x.key)).toEqual(["scr_1", "scr_2"]);
  });

  it("acts once on new matches, and forgets a lifted probation so it can fire again", () => {
    const p = plan([m("scr_2"), m("scr_3")], new Set(["scr_1", "scr_2"]), "scribe_on_probation", true);
    expect(p.act.map((x) => x.key)).toEqual(["scr_3"]);
    expect(p.forget).toEqual(["scr_1"]);
    // Events like call-outs are never forgotten, even when they age out of the window.
    expect(plan([], new Set(["drp_1"]), "call_out", true).forget).toEqual([]);
  });

  it("reads as a sentence", () => {
    expect(ruleSentence("scribe_on_probation", "notify_chiefs")).toBe("When a scribe goes on probation, notify their Chief Scribe.");
    expect(ruleSentence("call_out", "notify_user", "Ale")).toBe("When a scribe calls out, notify Ale.");
    expect(ruleSentence("open_shift_soon", "create_task")).toBe("When a shift is still open 2 days before it starts, add a task.");
  });
});
