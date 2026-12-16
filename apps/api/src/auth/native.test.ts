import { describe, expect, it } from "vitest";
import { challengeFor } from "./native";

describe("challengeFor", () => {
  it("matches the PKCE S256 test vector the Android and Mac apps use (RFC 7636 appendix B)", async () => {
    expect(await challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
});
