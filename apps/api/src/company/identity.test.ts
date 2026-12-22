/** Every link and name sent for a company comes from company/identity.ts (docs/adr/0073). */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..");
/** Every source file's code, without comments. */
const sources = Object.fromEntries(
  (readdirSync(SRC, { recursive: true }) as string[])
    .map((f) => f.replaceAll("\\", "/"))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => [f, readFileSync(join(SRC, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")]),
);
/** The site's own address, not a company's: CORS and the socket, the push key's contact, the address rules themselves, and the owner console (Roster's, on the shared address). */
const ALLOWED = ["index.ts", "notifications/webpush.ts", "company/address.ts", "owner/staff.ts"];

describe("company identity", () => {
  it("is the only way to a company's address: no other file builds links from env.APP_URL", () => {
    const files = Object.entries(sources).filter(([, src]) => /\benv\.APP_URL\b/.test(src));
    expect(files.length).toBeGreaterThan(0);
    expect(files.map(([f]) => f).filter((f) => !ALLOWED.includes(f))).toEqual([]);
  });

  it("no code answers or sends text that names ScribeAmerica", () => {
    const named = Object.entries(sources).filter(([, src]) => /scribeamerica/i.test(src));
    expect(named.map(([f]) => f)).toEqual([]);
  });
});
