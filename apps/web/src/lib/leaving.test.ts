import { describe, expect, it } from "vitest";
import { mergeLeaving } from "./leaving";

const k = (s: string) => s;
describe("mergeLeaving (MOT4)", () => {
  it("keeps a handled row where it was while it folds away", () => {
    const gone = new Map([["b", { item: "b", index: 1 }]]);
    expect(mergeLeaving(["a", "c"], k, gone)).toEqual([
      { item: "a", leaving: false },
      { item: "b", leaving: true },
      { item: "c", leaving: false },
    ]);
  });
  it("puts several back in order, and the last row at the end", () => {
    const gone = new Map([
      ["d", { item: "d", index: 3 }],
      ["a", { item: "a", index: 0 }],
    ]);
    expect(mergeLeaving(["b", "c"], k, gone).map((r) => `${r.item}${r.leaving ? "-" : ""}`)).toEqual(["a-", "b", "c", "d-"]);
  });
  it("ignores a row that came back", () => {
    const gone = new Map([["a", { item: "a", index: 0 }]]);
    expect(mergeLeaving(["a"], k, gone)).toEqual([{ item: "a", leaving: false }]);
  });
});
