import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ES } from "./i18n-es";
import { loadSpanish, translate } from "./i18n";

const portalDir = join(import.meta.dirname, "..", "portal");
const sources = readdirSync(portalDir)
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => readFileSync(join(portalDir, f), "utf8"));
const keys = new Set(sources.flatMap((s) => [...s.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!)));
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("Spanish portal strings", () => {
  it("translates every string the portal passes to t()", () => {
    expect([...keys].filter((k) => !(k in ES))).toEqual([]);
  });
  it("keeps the same {placeholders}", () => {
    for (const [en, es] of Object.entries(ES)) expect(placeholders(es), en).toEqual(placeholders(en));
  });
  it("fills placeholders and falls back to English", async () => {
    await loadSpanish();
    expect(translate("es", "{n} scribes free", { n: 3 })).toBe("3 escribas libres");
    expect(translate("es", "Not in the dictionary")).toBe("Not in the dictionary");
    expect(translate("en", "Covered by {name}", { name: "Sam" })).toBe("Covered by Sam");
  });
});
