import { describe, expect, it } from "vitest";
import { MEDICAL_SCRIBE_WORDS, STARTER_KIT_INFO, guessPlural, kitWords, lowerWord, resolveWords, roleWord, sameWords } from "./words";
import { WordsInput } from "./words-input";
import { TrainingStepInput } from "./training-steps";

describe("words (docs/adr/0066)", () => {
  it("defaults to ScribeAmerica's words, filling blanks", () => {
    expect(resolveWords(null)).toEqual(MEDICAL_SCRIBE_WORDS);
    const w = resolveWords({ worker: { one: "nurse", many: " " }, roles: { chief_scribe: "" } });
    expect(w.worker).toEqual({ one: "nurse", many: "scribes" });
    expect(w.roles.chief_scribe).toBe("Chief Scribe");
    expect(sameWords(resolveWords({}), MEDICAL_SCRIBE_WORDS)).toBe(true);
  });

  it("labels roles with the company's words", () => {
    expect(roleWord("scribe")).toBe("Scribe");
    expect(roleWord("chief_scribe")).toBe("Chief Scribe");
    const ma = kitWords("medical_assistants");
    expect(roleWord("scribe", ma)).toBe("Medical assistant");
    expect(roleWord("chief_scribe", ma)).toBe("Lead Medical Assistant");
    expect(roleWord("client", ma)).toBe("Client");
  });

  it("lowers level names for mid-sentence use, keeping acronyms", () => {
    expect(lowerWord("Division")).toBe("division");
    expect(lowerWord("ICU team")).toBe("ICU team");
    expect(lowerWord("MA pod")).toBe("MA pod");
  });

  it("guesses plurals", () => {
    expect(guessPlural("clinic")).toBe("clinics");
    expect(guessPlural("facility")).toBe("facilities");
    expect(guessPlural("coach")).toBe("coaches");
    expect(guessPlural("day")).toBe("days");
  });

  it("checks words people type", () => {
    expect(WordsInput.safeParse({ worker: { one: "medical assistant", many: "medical assistants" } }).success).toBe(true);
    expect(WordsInput.safeParse({ worker: { one: "", many: "x" } }).success).toBe(false);
    expect(WordsInput.safeParse({ worker: { one: "<script>", many: "x" } }).success).toBe(false);
    expect(WordsInput.safeParse({ nurse: { one: "a", many: "b" } }).success).toBe(false);
  });

  it("every kit's training steps are valid steps, and its rules point at its own credentials", () => {
    for (const kit of Object.values(STARTER_KIT_INFO)) {
      const keys = new Set(kit.credentials.map((c) => c.key));
      for (const { credential, ...s } of kit.path?.steps ?? []) {
        expect(TrainingStepInput.safeParse({ ...s, requirementTypeId: credential ? "rqt_x" : null }).success, s.id).toBe(true);
        if (credential) expect(keys.has(credential)).toBe(true);
      }
      for (const r of kit.rules) if (r.kind === "credential") expect(keys.has(r.credential!)).toBe(true);
    }
  });
});
