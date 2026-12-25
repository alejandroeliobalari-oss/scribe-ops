import { describe, expect, it } from "vitest";
import { withParams } from "./url-state";

describe("withParams", () => {
  it("sets, changes and removes keys, and keeps the rest", () => {
    expect(withParams("?a=1&b=2", { b: "3", c: "4" })).toBe("a=1&b=3&c=4");
    expect(withParams("?a=1&b=2", { a: undefined, b: "" })).toBe("");
  });
});
