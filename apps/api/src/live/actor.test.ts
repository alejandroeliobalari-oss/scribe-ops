import { describe, expect, it } from "vitest";
import { initialsOf, liveActor } from "./actor";

describe("live actor (MOT5)", () => {
  it("makes initials from a name", () => {
    expect(initialsOf("Drew Patel")).toBe("DP");
    expect(initialsOf("  Ana  María  López ")).toBe("AL");
    expect(initialsOf("Cher")).toBe("CH");
    expect(initialsOf("")).toBe("?");
  });
  it("is visible inside the request and gone outside it", async () => {
    let seen: unknown;
    await liveActor.run({ id: "u1", initials: "DP" }, async () => {
      await Promise.resolve();
      seen = liveActor.getStore();
    });
    expect(seen).toEqual({ id: "u1", initials: "DP" });
    expect(liveActor.getStore()).toBeUndefined();
  });
});
