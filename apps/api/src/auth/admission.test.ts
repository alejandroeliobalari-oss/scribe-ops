import { describe, expect, it } from "vitest";
import { bestRefusal, decideAdmission, type AdmissionInput } from "./admission";

const base: AdmissionInput = {
  email: "ale@scribeamerica.com",
  emailVerified: true,
  firstAdminEmail: "ale@scribeamerica.com",
  existingUser: false,
  anyAdminExists: false,
  invitedScribe: false,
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
  it("keeps a removed manager out", () => {
    expect(decideAdmission({ ...base, existingUser: true, removedUser: true, anyAdminExists: true })).toEqual({ ok: false, reason: "not_invited" });
  });
  it("links an invited scribe", () => {
    expect(
      decideAdmission({ ...base, email: "sam@scribeamerica.com", anyAdminExists: true, invitedScribe: true }),
    ).toEqual({ ok: true, action: "link_scribe" });
  });
  it("lets an existing user back in", () => {
    expect(decideAdmission({ ...base, existingUser: true, anyAdminExists: true })).toEqual({
      ok: true,
      action: "existing",
    });
  });
  it("rejects unverified email", () => {
    expect(decideAdmission({ ...base, emailVerified: false })).toEqual({ ok: false, reason: "unverified" });
  });
});

describe("decideAdmission per company (docs/adr/0067)", () => {
  const known = { ...base, email: "sam@acme.com", anyAdminExists: true, existingUser: true };
  it("refuses everyone in a suspended or closed company", () => {
    expect(decideAdmission({ ...known, companyStatus: "suspended" })).toEqual({ ok: false, reason: "suspended" });
    expect(decideAdmission({ ...known, companyStatus: "closed" })).toEqual({ ok: false, reason: "suspended" });
    expect(decideAdmission({ ...known, companyStatus: "active" })).toEqual({ ok: true, action: "existing" });
  });
  it("applies the sign-in rule to staff", () => {
    expect(decideAdmission({ ...known, signInDomains: ["scribeamerica.com"] })).toEqual({ ok: false, reason: "wrong_domain" });
    expect(decideAdmission({ ...known, signInDomains: ["ACME.com"] })).toEqual({ ok: true, action: "existing" });
    expect(decideAdmission({ ...known, existingUser: false, invitedScribe: true, signInDomains: ["scribeamerica.com"] })).toEqual({ ok: false, reason: "wrong_domain" });
    expect(decideAdmission({ ...known, signInDomains: [] })).toEqual({ ok: true, action: "existing" });
  });
  it("never applies the sign-in rule to Client and Provider logins", () => {
    expect(decideAdmission({ ...known, outsideLogin: true, signInDomains: ["scribeamerica.com"] })).toEqual({ ok: true, action: "existing" });
  });
  it("shows the most useful refusal", () => {
    expect(bestRefusal(["not_invited", "wrong_domain"])).toBe("wrong_domain");
    expect(bestRefusal(["wrong_domain", "suspended"])).toBe("suspended");
    expect(bestRefusal([])).toBe("not_invited");
  });
});
