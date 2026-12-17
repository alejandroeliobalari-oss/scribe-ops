import { describe, expect, it } from "vitest";
import { can, canAssignRole, isManager, permissionsOf, seesAllDivisions, sitesInScope } from "./access";

const sites = [
  { id: "s1", divisionId: "north" },
  { id: "s2", divisionId: "south" },
  { id: "s3", divisionId: "north" },
  { id: "s4", divisionId: null },
];

describe("permissions", () => {
  it("gives senior roles everything and Chief Scribes scheduling only", () => {
    expect(permissionsOf("account_manager")).toEqual(["schedule", "edit_directory", "settings", "team"]);
    expect(permissionsOf("senior_chief")).toEqual(["schedule", "edit_directory", "settings", "team"]);
    expect(permissionsOf("chief_scribe")).toEqual(["schedule"]);
    expect(permissionsOf("scribe")).toEqual([]);
    expect(can("chief_scribe", "edit_directory")).toBe(false);
    expect(can("chief_scribe", "schedule")).toBe(true);
  });

  it("knows who is a manager", () => {
    expect(isManager("scribe")).toBe(false);
    expect(isManager("chief_scribe")).toBe(true);
    expect(seesAllDivisions("chief_scribe")).toBe(false);
    expect(seesAllDivisions("senior_chief")).toBe(true);
  });
});

describe("sitesInScope", () => {
  it("gives senior roles every Site", () => {
    expect(sitesInScope("senior_chief", [], sites)).toBe("all");
    expect(sitesInScope("account_manager", [], sites)).toBe("all");
  });

  it("limits a Chief Scribe to their Divisions' Sites, across several Divisions", () => {
    expect(sitesInScope("chief_scribe", ["north"], sites)).toEqual(["s1", "s3"]);
    expect(sitesInScope("chief_scribe", ["north", "south"], sites)).toEqual(["s1", "s2", "s3"]);
  });

  it("hides Sites with no Division from Chief Scribes, and everything from a Chief with no Divisions or a Scribe", () => {
    expect(sitesInScope("chief_scribe", ["north"], sites)).not.toContain("s4");
    expect(sitesInScope("chief_scribe", [], sites)).toEqual([]);
    expect(sitesInScope("scribe", ["north"], sites)).toEqual([]);
  });
});

describe("canAssignRole", () => {
  const senior = { role: "senior_chief" as const, userId: "u1" };
  const sam = { role: "account_manager" as const, userId: "u2" };
  const chief = { role: "chief_scribe" as const, userId: "u3" };

  it("lets senior roles add Chief Scribes and Senior Chiefs", () => {
    expect(canAssignRole(senior, { to: "chief_scribe" })).toBe(true);
    expect(canAssignRole(senior, { to: "senior_chief" })).toBe(true);
  });

  it("lets senior roles add a Senior Account Manager, but only one can change or remove another", () => {
    expect(canAssignRole(senior, { to: "account_manager" })).toBe(true);
    expect(canAssignRole(senior, { userId: "u9", from: "chief_scribe", to: "account_manager" })).toBe(false);
    expect(canAssignRole(senior, { userId: "u9", from: "account_manager", to: "chief_scribe" })).toBe(false);
    expect(canAssignRole(sam, { to: "account_manager" })).toBe(true);
  });

  it("refuses Chief Scribes, self-changes and the scribe role", () => {
    expect(canAssignRole(chief, { to: "chief_scribe" })).toBe(false);
    expect(canAssignRole(senior, { userId: "u1", from: "senior_chief", to: "chief_scribe" })).toBe(false);
    expect(canAssignRole(sam, { to: "scribe" })).toBe(false);
  });
});
