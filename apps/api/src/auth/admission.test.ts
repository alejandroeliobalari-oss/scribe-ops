import { describe, expect, it } from "vitest";
import { decideAdmission, type AdmissionInput } from "./admission";

const base: AdmissionInput = {
  email: "ale@scribeamerica.com",
  emailVerified: true,
  firstAdminEmail: "ale@scribeamerica.com",
  existingRole: null,
  anyAdminExists: false,
};

describe("decideAdmission", () => {
  it("bootstraps the first admin", () => {
    expect(decideAdmission(base)).toEqual({ ok: true, action: "bootstrap_admin" });
  });
  it("does not bootstrap a second admin", () => {
    expect(decideAdmission({ ...base, anyAdminExists: true })).toEqual({ ok: false, reason: "not_invited" });
  });
  it("accepts any Google account but only lets known people in", () => {
    expect(decideAdmission({ ...base, email: "ale@gmail.com", firstAdminEmail: "ale@gmail.com" })).toEqual({ ok: true, action: "bootstrap_admin" });
    expect(decideAdmission({ ...base, email: "stranger@gmail.com", anyAdminExists: true })).toEqual({ ok: false, reason: "not_invited" });
  });
  it("lets an existing admin back in", () => {
    expect(decideAdmission({ ...base, existingRole: "admin", anyAdminExists: true })).toEqual({ ok: true, action: "existing" });
  });
  it("keeps scribes out: Roster is admin-only", () => {
    expect(decideAdmission({ ...base, email: "sam@scribeamerica.com", existingRole: "scribe", anyAdminExists: true })).toEqual({
      ok: false,
      reason: "admin_only",
    });
    // A Scribe in the directory who never signed in is just a stranger to sign-in.
    expect(decideAdmission({ ...base, email: "sam@scribeamerica.com", anyAdminExists: true })).toEqual({ ok: false, reason: "not_invited" });
  });
  it("rejects unverified email", () => {
    expect(decideAdmission({ ...base, emailVerified: false })).toEqual({ ok: false, reason: "unverified" });
  });
});
