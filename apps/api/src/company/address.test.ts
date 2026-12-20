import { describe, expect, it } from "vitest";
import { companyUrl, parseHost, rootUrl, slugInState } from "./address";

describe("parseHost", () => {
  const d = "rosterapp.com";
  it("reads the root, www and auth as the shared root", () => {
    expect(parseHost("rosterapp.com", d)).toEqual({ kind: "root" });
    expect(parseHost("www.rosterapp.com", d)).toEqual({ kind: "root" });
    expect(parseHost("AUTH.rosterapp.com:443", d)).toEqual({ kind: "root" });
  });
  it("reads a company's address", () => {
    expect(parseHost("scribeamerica.rosterapp.com", d)).toEqual({ kind: "company", slug: "scribeamerica" });
    expect(parseHost("Acme-Care.RosterApp.com.", d)).toEqual({ kind: "company", slug: "acme-care" });
  });
  it("ignores other hosts and deeper names", () => {
    expect(parseHost("roster.alejandro6032.workers.dev", d)).toEqual({ kind: "other" });
    expect(parseHost("a.b.rosterapp.com", d)).toEqual({ kind: "other" });
    expect(parseHost("evilrosterapp.com", d)).toEqual({ kind: "other" });
  });
});

describe("addresses", () => {
  const multi = { ROSTER_DOMAIN: "rosterapp.com", APP_URL: "https://x.workers.dev", API_URL: "https://x.workers.dev" };
  const single = { ROSTER_DOMAIN: "", APP_URL: "https://x.workers.dev", API_URL: "https://x.workers.dev" };
  it("uses the company address only in multi-company mode", () => {
    expect(companyUrl(multi, "acme")).toBe("https://acme.rosterapp.com");
    expect(companyUrl(single, "acme")).toBe("https://x.workers.dev");
    expect(rootUrl(multi)).toBe("https://rosterapp.com");
    expect(rootUrl(single)).toBe("https://x.workers.dev");
  });
  it("finds the company in an OAuth state", () => {
    expect(slugInState("acme-care.Abc_123-x")).toBe("acme-care");
    expect(slugInState("Abc_123-x")).toBeNull();
    expect(slugInState("evil.com/x.abc")).toBeNull();
    expect(slugInState(undefined)).toBeNull();
  });
});
