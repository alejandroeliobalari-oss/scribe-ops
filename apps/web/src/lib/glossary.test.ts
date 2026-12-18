import { describe, expect, it } from "vitest";
import { define, parseGlossary } from "./glossary";

describe("glossary terms (FIR4)", () => {
  it("reads the repo glossary, including abbreviations", () => {
    expect(define("LDA")).toMatch(/last day a departing Scribe/i);
    expect(define("Last Day Available")).toBe(define("LDA"));
    expect(define("Fair First Claim")).toMatch(/weekly cap/i);
    expect(define("standby")).toMatch(/free to be called/i);
  });
  it("skips Avoid lines", () => {
    const g = parseGlossary("**Thing**:\nWhat it is.\n_Avoid_: other");
    expect(g.get("thing")).toBe("What it is.");
  });
});
