/**
 * The Content-Security-Policy in public/_headers allows inline scripts only by hash
 * (docs/adr/0054). Changing an inline <script> in index.html means updating its sha256 there.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const headers = readFileSync(join(root, "public/_headers"), "utf8");

describe("Content-Security-Policy", () => {
  it("allows every inline script in index.html by its hash", () => {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
    const csp = headers.split("\n").find((l) => l.trim().startsWith("Content-Security-Policy:")) ?? "";
    for (const s of scripts) {
      const hash = `'sha256-${createHash("sha256").update(s).digest("base64")}'`;
      expect(csp, `add ${hash} to script-src in public/_headers`).toContain(hash);
    }
  });

  it("never allows unsafe inline or eval scripts", () => {
    const scriptSrc = /script-src([^;]*)/.exec(headers)?.[1] ?? "";
    expect(scriptSrc).not.toContain("unsafe-inline");
    expect(scriptSrc).not.toContain("unsafe-eval");
  });
});
