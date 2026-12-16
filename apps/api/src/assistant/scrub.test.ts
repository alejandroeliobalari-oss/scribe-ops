import { describe, expect, it } from "vitest";
import { cleanOutput, maskPatientIdentifiers, newestPart, prepareBody } from "./scrub";

describe("newestPart", () => {
  it("drops quoted history, forwarded blocks and signatures", () => {
    const body = "Yes, my last day is March 14.\n\n--\nSam\n\nOn Mon, Jan 4, 2027 at 9:00 AM Admin <a@x.com> wrote:\n> Please confirm your LDA";
    expect(newestPart(body)).toBe("Yes, my last day is March 14.");
    expect(newestPart("Can't make it.\nSent from my iPhone\n\nold stuff")).toBe("Can't make it.");
    expect(newestPart("hi\n---------- Forwarded message ----------\nFrom: x")).toBe("hi");
  });
});

describe("maskPatientIdentifiers", () => {
  it("masks MRNs, DOBs, SSNs, rooms and cued patient names", () => {
    const out = maskPatientIdentifiers("Patient John Smith, MRN 12345678, DOB 01/02/1960, room 12B, SSN 123-45-6789");
    expect(out).not.toMatch(/John|Smith|12345678|1960|12B|6789/);
  });
  it("leaves ordinary scheduling text alone", () => {
    const t = "Can Taylor cover my shift on 2027-01-12 at North Clinic?";
    expect(maskPatientIdentifiers(t)).toBe(t);
  });
});

describe("prepareBody / cleanOutput", () => {
  it("caps the body length", () => {
    expect(prepareBody("a".repeat(10000)).length).toBe(6000);
  });
  it("collapses whitespace, masks and truncates AI output", () => {
    expect(cleanOutput("  hello \n world ", 50)).toBe("hello world");
    expect(cleanOutput("x".repeat(20), 10)).toHaveLength(10);
    expect(cleanOutput("", 10)).toBeUndefined();
    expect(cleanOutput("pt Jane Doe needs a note", 100)).not.toContain("Jane");
  });
});
