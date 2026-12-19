import { describe, expect, it } from "vitest";
import { HelpAskInput, rankHelp } from "@scribe-ops/shared";
import { helpSources } from "./help-ask";

describe("ask the help drawer (ONB7)", () => {
  it("sends entries the API accepts", () => {
    const sources = helpSources();
    expect(sources.length).toBeGreaterThan(20);
    const picked = rankHelp("How do I approve a shift request?", sources, "/approvals", 5);
    expect(picked.length).toBeGreaterThan(0);
    expect(() => HelpAskInput.parse({ question: "How do I approve a shift request?", sources: picked })).not.toThrow();
  });

  it("finds glossary words and abbreviations", () => {
    const sources = helpSources();
    expect(rankHelp("What does LDA mean?", sources, "/", 5).some((s) => s.title === "Roster's words" || s.title === "Abbreviations")).toBe(true);
  });
});
