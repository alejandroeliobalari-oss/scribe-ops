import { describe, expect, it } from "vitest";
import { canDecideScribeChange, canEditScribe, canSetScribeDivision, scribeChangeLines, scribeChangesFrom, ScribeChangeSet } from "./scribe-profiles";

describe("scribe profile permissions", () => {
  it("lets senior roles edit everyone and chiefs only their own division", () => {
    expect(canEditScribe("senior_chief", null, [])).toBe(true);
    expect(canEditScribe("account_manager", null, ["div_s"])).toBe(true);
    expect(canEditScribe("chief_scribe", ["div_n"], ["div_n"])).toBe(true);
    expect(canEditScribe("chief_scribe", ["div_n"], ["div_s", "div_n"])).toBe(true);
    expect(canEditScribe("chief_scribe", ["div_n"], ["div_s"])).toBe(false);
    expect(canEditScribe("chief_scribe", ["div_n"], [])).toBe(false);
    expect(canEditScribe("scribe", [], ["div_n"])).toBe(false);
  });
  it("keeps division moves and no-division decisions with senior roles", () => {
    expect(canSetScribeDivision("chief_scribe")).toBe(false);
    expect(canSetScribeDivision("senior_chief")).toBe(true);
    expect(canDecideScribeChange("chief_scribe", ["div_s"], { divisionIds: ["div_n", "div_s"] })).toBe(true);
    expect(canDecideScribeChange("chief_scribe", ["div_s"], { divisionIds: [] })).toBe(false);
    expect(canDecideScribeChange("senior_chief", null, { divisionIds: [] })).toBe(true);
  });
});

describe("scribe change sets", () => {
  it("keeps only what differs, ignoring site order", () => {
    const current = { name: "Kim", phone: null, siteIds: ["a", "b"], languages: [] as string[], active: true };
    expect(scribeChangesFrom(current, { name: "Kim", phone: "555", siteIds: ["b", "a"], languages: ["Spanish"], active: true })).toEqual({ phone: "555", languages: ["Spanish"] });
  });
  it("describes each change for the approver", () => {
    expect(scribeChangeLines({ active: true, siteIds: ["a"], gender: null }, { active: false, siteIds: ["a", "b"], gender: "female" }, (id) => id.toUpperCase())).toEqual([
      { field: "active", label: "Active", from: "Yes", to: "No" },
      { field: "gender", label: "Gender", from: "None", to: "Female" },
      { field: "siteIds", label: "Site Training", from: "A", to: "A, B" },
    ]);
  });
  it("refuses fields a request can't change", () => {
    expect(ScribeChangeSet.safeParse({ divisionIds: ["div_s"] }).success).toBe(false);
  });
});
