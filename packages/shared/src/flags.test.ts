import { describe, expect, it } from "vitest";
import { FEATURE_FLAGS, resolveFlag, resolveFlags } from "./flags";

describe("feature flags", () => {
  it("are all on, whatever was saved", () => {
    expect(resolveFlag("chat")).toBe(true);
    expect(resolveFlag("session_controls", [{ flag: "session_controls", divisionId: null, enabled: false }], [])).toBe(true);
  });

  it("resolves every flag", () => {
    const all = resolveFlags();
    expect(Object.keys(all)).toEqual(FEATURE_FLAGS.map((f) => f.key));
    expect(Object.values(all).every(Boolean)).toBe(true);
  });
});
