import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS, resolveFlag, resolveFlags, type FlagOverride } from "./flags";

const off = "session_controls"; // defaultOn false
const on = "whats_new"; // defaultOn true

describe("resolveFlag", () => {
  it("falls back to the default", () => {
    expect(resolveFlag(off, [], [])).toBe(false);
    expect(resolveFlag(on, [], "all")).toBe(true);
    expect(resolveFlag("unknown_flag", [], "all")).toBe(false);
  });

  it("uses the org choice over the default", () => {
    const o: FlagOverride[] = [{ flag: off, divisionId: null, enabled: true }];
    expect(resolveFlag(off, o, [])).toBe(true);
    expect(resolveFlag(off, o, ["div_a"])).toBe(true);
  });

  it("lets a Division choice win for its Chief Scribes only", () => {
    const o: FlagOverride[] = [{ flag: off, divisionId: "div_a", enabled: true }];
    expect(resolveFlag(off, o, ["div_a"])).toBe(true);
    expect(resolveFlag(off, o, ["div_b"])).toBe(false);
    expect(resolveFlag(off, o, [])).toBe(false); // Scribes follow the org
    expect(resolveFlag(off, o, "all")).toBe(true); // senior roles can try it
    const offForA: FlagOverride[] = [
      { flag: on, divisionId: null, enabled: true },
      { flag: on, divisionId: "div_a", enabled: false },
    ];
    expect(resolveFlag(on, offForA, ["div_a"])).toBe(false);
    expect(resolveFlag(on, offForA, ["div_a", "div_b"])).toBe(false);
    expect(resolveFlag(on, offForA, ["div_b"])).toBe(true);
  });

  it("resolves every flag", () => {
    expect(Object.keys(resolveFlags([], "all"))).toEqual(FEATURE_FLAGS.map((f) => f.key));
  });
});
