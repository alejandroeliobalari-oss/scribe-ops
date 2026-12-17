import { describe, expect, it } from "vitest";
import { csvCell, exportFileName, parseCsv, toCsv } from "./export";
import { findDuplicates, guessHumanityMapping, mappingProblems, nameTokensKey, personKey } from "./humanity";

describe("CSV", () => {
  it("parses quotes, doubled quotes, CRLF, a BOM and blank lines", () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n\r\n"multi\nline",2')).toEqual([["a", "b"], ["x, y", 'say "hi"'], ["multi\nline", "2"]]);
  });
  it("writes CSV that round-trips and never runs formulas", () => {
    const table = { columns: ["Name", "Note"], rows: [["Lee, Ann", '=HYPERLINK("x")'], [null, 3]] };
    expect(parseCsv(toCsv(table))).toEqual([["Name", "Note"], ["Lee, Ann", `'=HYPERLINK("x")`], ["", "3"]]);
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell("-5")).toBe("'-5");
    expect(exportFileName("Shifts 2026-12-01 to 2026-12-31")).toBe("shifts-2026-12-01-to-2026-12-31.csv");
  });
});

describe("Humanity column mapping", () => {
  it("guesses Humanity's staff export columns", () => {
    const m = guessHumanityMapping("employees", ["Employee ID", "First Name", "Last Name", "Email", "Mobile Phone", "Locations", "Hire Date"]);
    expect(m).toMatchObject({ firstName: 1, lastName: 2, email: 3, phone: 4, sites: 5, startDate: 6, name: null });
    expect(mappingProblems("employees", m)).toEqual([]);
  });
  it("guesses shift export columns and never maps patient or notes columns", () => {
    const m = guessHumanityMapping("shifts", ["Date", "Start Time", "End Time", "Employee", "Position", "Schedule", "Patient", "Notes"]);
    expect(m).toMatchObject({ date: 0, start: 1, end: 2, employee: 3, provider: 4, site: 5 });
    expect(Object.values(m)).not.toContain(6);
    expect(Object.values(m)).not.toContain(7);
  });
  it("reads Start Date/End Date as date-time columns", () => {
    const m = guessHumanityMapping("shifts", ["Start Date", "End Date", "Position"]);
    expect(m).toMatchObject({ date: null, start: 0, end: 1, provider: 2 });
  });
  it("says what's missing", () => {
    expect(mappingProblems("shifts", { start: 0 })).toHaveLength(2);
  });
});

describe("names and duplicates", () => {
  it("normalises names", () => {
    expect(personKey("Dr. Lee, Ann MD")).toBe("ann lee");
    expect(personKey("Lee, MD")).toBe("lee");
    expect(nameTokensKey("Ann Lee")).toBe(nameTokensKey("LEE, Ann"));
  });
  it("finds same email, phone, name and near-identical names", () => {
    const pairs = findDuplicates([
      { id: "1", name: "Sam Rivera", emails: ["sam@x.com"], phone: "(555) 111-2222" },
      { id: "2", name: "Rivera, Sam", emails: ["SAM@x.com"] },
      { id: "3", name: "Samuel Rivera", phone: "+1 555 111 2222" },
      { id: "4", name: "Sam Riviera" },
      { id: "5", name: "Jo Park" },
      { id: "6", name: "Bo Park" },
    ]);
    const r = Object.fromEntries(pairs.map((p) => [`${p.a.id}-${p.b.id}`, p.reasons]));
    expect(r["1-2"]).toEqual(["same_email", "same_name"]);
    expect(r["1-3"]).toEqual(["same_phone"]);
    expect(r["1-4"]).toEqual(["similar_name"]);
    expect(r["5-6"]).toBeUndefined();
  });
});
