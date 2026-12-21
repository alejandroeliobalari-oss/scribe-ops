import { describe, expect, it } from "vitest";
import { emailMatchesDomains, normalizeDomains, slugFromName, slugProblem, trimChar } from "./company";

describe("company addresses", () => {
  it("checks the shape of an address", () => {
    expect(slugProblem("scribeamerica")).toBeNull();
    expect(slugProblem("acme-care-2")).toBeNull();
    expect(slugProblem("ab")).toBe("too_short");
    expect(slugProblem("a".repeat(41))).toBe("too_long");
    expect(slugProblem("Acme")).toBe("characters");
    expect(slugProblem("acme_care")).toBe("characters");
    expect(slugProblem("-acme")).toBe("dashes");
    expect(slugProblem("ac--me")).toBe("dashes");
    expect(slugProblem("www")).toBe("reserved");
    expect(slugProblem("owner")).toBe("reserved");
  });
  it("guesses an address from a name", () => {
    expect(slugFromName("St. Mary's Scribes")).toBe("st-marys-scribes");
    expect(slugFromName("Clínica Núñez")).toBe("clinica-nunez");
    expect(slugFromName("AB")).toBe("ab-roster");
    expect(slugProblem(slugFromName("My scribe team"))).toBeNull();
  });
  it("matches emails to a sign-in rule", () => {
    expect(emailMatchesDomains("a@scribeamerica.com", null)).toBe(true);
    expect(emailMatchesDomains("a@scribeamerica.com", ["scribeamerica.com"])).toBe(true);
    expect(emailMatchesDomains("a@SCRIBEAMERICA.com", ["scribeamerica.com"])).toBe(true);
    expect(emailMatchesDomains("a@gmail.com", ["scribeamerica.com"])).toBe(false);
    expect(emailMatchesDomains("a@evil-scribeamerica.com", ["scribeamerica.com"])).toBe(false);
    expect(normalizeDomains([" @Acme.com", "acme.com", ""])).toEqual(["acme.com"]);
  });
});

describe("trimChar", () => {
  it("trims one character from both ends, fast on long runs", () => {
    expect(trimChar("--a-b--", "-")).toBe("a-b");
    expect(trimChar("....", ".")).toBe("");
    const t0 = Date.now();
    trimChar("-".repeat(100_000) + "x", "-");
    expect(Date.now() - t0).toBeLessThan(100);
  });
});
