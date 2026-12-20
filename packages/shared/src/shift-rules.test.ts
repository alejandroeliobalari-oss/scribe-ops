import { describe, expect, it } from "vitest";
import { DEFAULT_SHIFT_RULES, ShiftRulesInput, diffRules, ruleIdFor, ruleMisses, ruleWarnings, type ShiftRule } from "./shift-rules";

const rule = (over: Partial<ShiftRule>): ShiftRule => ({ id: "r1", kind: "credential", mode: "warn", scope: { kind: "all" }, requirementTypeId: "bls", trainingPathId: null, ...over });
const shift = { siteId: "s1", nodeIds: ["div_n", "client_a"], date: "2027-01-10" };
const names = { credential: () => "BLS", path: () => "New scribe", site: () => "North Clinic", node: () => "North" };

describe("shift rules", () => {
  it("defaults reproduce the provider language and gender warning exactly", () => {
    const w = ruleWarnings(ruleMisses(DEFAULT_SHIFT_RULES, { languages: ["English"] }, { ...shift, needs: { language: "Spanish" } }));
    expect(w).toEqual([{ kind: "needs", message: "Provider needs a Spanish speaker" }]);
  });

  it("checks credentials against the shift's date", () => {
    const r = [rule({})];
    expect(ruleMisses(r, {}, shift, names)[0]?.message).toBe("No approved BLS on file");
    expect(ruleMisses(r, { credentials: new Map([["bls", null]]) }, shift)).toEqual([]);
    expect(ruleMisses(r, { credentials: new Map([["bls", "2027-01-10"]]) }, shift)).toEqual([]);
    expect(ruleMisses(r, { credentials: new Map([["bls", "2027-01-09"]]) }, shift, names)[0]?.message).toBe("BLS expires 2027-01-09, before this shift");
  });

  it("scopes rules to a site or a group and everything under it", () => {
    const atSite = rule({ scope: { kind: "site", siteId: "s2" } });
    const inGroup = rule({ id: "r2", scope: { kind: "node", nodeId: "client_a" } });
    expect(ruleMisses([atSite], {}, shift)).toEqual([]);
    expect(ruleMisses([inGroup], {}, shift)).toHaveLength(1);
    expect(ruleMisses([inGroup], {}, { ...shift, nodeIds: ["client_b"] })).toEqual([]);
  });

  it("site training skips remote shifts; training needs the path finished", () => {
    const st = rule({ kind: "site_training", requirementTypeId: null });
    expect(ruleMisses([st], {}, shift, names)[0]?.message).toBe("No site training for North Clinic");
    expect(ruleMisses([st], {}, { ...shift, remote: true })).toEqual([]);
    expect(ruleMisses([st], { trainedSiteIds: new Set(["s1"]) }, shift)).toEqual([]);
    const tr = rule({ kind: "training", requirementTypeId: null, trainingPathId: "p1" });
    expect(ruleMisses([tr], {}, shift, names)[0]?.message).toBe("Hasn't finished New scribe");
    expect(ruleMisses([tr], { finishedPathIds: new Set(["p1"]) }, shift)).toEqual([]);
  });

  it("hard blocks become rule_block warnings, other warn rules rule_warn", () => {
    const misses = ruleMisses([rule({ mode: "block" }), rule({ id: "r2", requirementTypeId: "cpr" })], {}, shift);
    expect(ruleWarnings(misses).map((w) => w.kind)).toEqual(["rule_block", "rule_warn"]);
  });

  it("validates: credential and training rules need their target, no duplicates", () => {
    expect(ShiftRulesInput.safeParse([rule({ requirementTypeId: null })]).success).toBe(false);
    expect(ShiftRulesInput.safeParse([rule({}), rule({ id: "r2", mode: "block" })]).success).toBe(false);
    expect(ShiftRulesInput.safeParse([rule({}), rule({ id: "r2", scope: { kind: "site", siteId: "s1" } })]).success).toBe(true);
  });

  it("describes what publishing changes", () => {
    const before = [rule({})];
    const after = [rule({ mode: "block" }), rule({ id: "r2", kind: "site_training", requirementTypeId: null })];
    const changes = diffRules(before, after, names);
    expect(changes).toEqual([
      { ruleId: "r1", change: "changed", label: "Current BLS, every shift", detail: "Pickups only → Hard block" },
      { ruleId: "r2", change: "added", label: "Site training, every shift", detail: "Pickups only" },
    ]);
    expect(diffRules(after, [], names).map((c) => c.change)).toEqual(["removed", "removed"]);
  });

  it("makes unique ids", () => {
    expect(ruleIdFor("site_training", ["site-training-1"])).toBe("site-training-2");
  });
});
