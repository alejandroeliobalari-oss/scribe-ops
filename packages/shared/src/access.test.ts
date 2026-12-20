import { describe, expect, it } from "vitest";
import { PERMISSIONS, allowed, can, canAssignRole, isManager, kindOfRole, permissionsOf, roleProblems, seesAllDivisions, providersInScope } from "./access";

const providers = [
  { id: "p1", divisionId: "north" },
  { id: "p2", divisionId: "south" },
  { id: "p3", divisionId: "north" },
  { id: "p4", divisionId: null },
];

describe("permissions", () => {
  it("gives senior roles everything and Chief Scribes scheduling only", () => {
    expect(permissionsOf("account_manager")).toEqual([...PERMISSIONS]);
    expect(permissionsOf("senior_chief")).toEqual(PERMISSIONS.filter((p) => p !== "top_access"));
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

describe("providersInScope", () => {
  it("gives senior roles every Provider", () => {
    expect(providersInScope("senior_chief", [], providers)).toBe("all");
    expect(providersInScope("account_manager", [], providers)).toBe("all");
  });

  it("limits a Chief Scribe to their Divisions' Providers, across several Divisions", () => {
    expect(providersInScope("chief_scribe", ["north"], providers)).toEqual(["p1", "p3"]);
    expect(providersInScope("chief_scribe", ["north", "south"], providers)).toEqual(["p1", "p2", "p3"]);
  });

  it("hides Providers with no Division from Chief Scribes, and everything from a Chief with no Divisions or a Scribe", () => {
    expect(providersInScope("chief_scribe", ["north"], providers)).not.toContain("p4");
    expect(providersInScope("chief_scribe", [], providers)).toEqual([]);
    expect(providersInScope("scribe", ["north"], providers)).toEqual([]);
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

describe("custom roles (docs/adr/0065)", () => {
  it("reads a user's own permissions, not their kind's defaults", () => {
    expect(allowed({ role: "chief_scribe", permissions: ["schedule", "edit_directory"] }, "edit_directory")).toBe(true);
    expect(allowed({ role: "senior_chief", permissions: ["schedule"] }, "settings")).toBe(false);
    expect(allowed({ role: "scribe", permissions: ["schedule"] }, "schedule")).toBe(false);
    expect(allowed({ role: "senior_chief" }, "settings")).toBe(true);
  });

  it("maps a custom role to the kind it behaves like", () => {
    expect(kindOfRole({ id: "rol_1", reach: "assigned", permissions: ["schedule"] })).toBe("chief_scribe");
    expect(kindOfRole({ id: "rol_2", reach: "all", permissions: ["schedule"] })).toBe("senior_chief");
    expect(kindOfRole({ id: "rol_3", reach: "all", permissions: ["schedule", "top_access"] })).toBe("account_manager");
    expect(kindOfRole({ id: "senior_chief", reach: "all", permissions: [] })).toBe("senior_chief");
  });

  it("needs the admin app for any permission, and every-group reach for top access", () => {
    expect(roleProblems({ permissions: ["settings"], reach: "all" })).toHaveLength(1);
    expect(roleProblems({ permissions: ["schedule", "top_access"], reach: "assigned" })).toHaveLength(1);
    expect(roleProblems({ permissions: ["schedule", "top_access"], reach: "all" })).toEqual([]);
  });

  it("treats a custom role with top access like a Senior Account Manager when assigning", () => {
    const senior = { role: "senior_chief" as const, userId: "u1", permissions: permissionsOf("senior_chief") };
    expect(canAssignRole(senior, { userId: "u9", from: "account_manager", to: "chief_scribe", fromTop: true })).toBe(false);
    expect(canAssignRole(senior, { userId: "u9", from: "chief_scribe", to: "senior_chief" })).toBe(true);
    const noTeam = { role: "senior_chief" as const, userId: "u2", permissions: permissionsOf("chief_scribe") };
    expect(canAssignRole(noTeam, { to: "chief_scribe" })).toBe(false);
  });
});
