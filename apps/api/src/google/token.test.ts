import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "./token";

const env = { TOKEN_ENCRYPTION_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))) };

describe("refresh token encryption", () => {
  it("round-trips and uses a fresh IV each time", async () => {
    const a = await encryptSecret(env, "1//refresh-token");
    const b = await encryptSecret(env, "1//refresh-token");
    expect(a).not.toBe(b);
    expect(await decryptSecret(env, a)).toBe("1//refresh-token");
  });
  it("refuses to run without a proper key", async () => {
    await expect(encryptSecret({}, "x")).rejects.toThrow(/TOKEN_ENCRYPTION_KEY/);
    await expect(encryptSecret({ TOKEN_ENCRYPTION_KEY: btoa("short") }, "x")).rejects.toThrow(/TOKEN_ENCRYPTION_KEY/);
  });
});
