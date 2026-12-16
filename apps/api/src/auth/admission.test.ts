import { describe, expect, it } from "vitest";
import { decideAdmission, type AdmissionInput } from "./admission";

const base: AdmissionInput = {
  email: "ale@scribeamerica.com",
  emailVerified: true,
  hostedDomain: "scribeamerica.com",
  allowedDomain: "scribeamerica.com",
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
  it("rejects personal Gmail even with a matching-looking email", () => {
    expect(decideAdmission({ ...base, hostedDomain: undefined })).toEqual({ ok: false, reason: "wrong_domain" });
    expect(decideAdmission({ ...base, email: "ale@gmail.com" })).toEqual({ ok: false, reason: "wrong_domain" });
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
