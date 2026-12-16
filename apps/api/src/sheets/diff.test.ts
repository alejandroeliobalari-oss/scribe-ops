import { describe, expect, it } from "vitest";
import { diffSheet, parseSheetDate, type DiffInput } from "./diff";

const sites = [
  { id: "s1", name: "Mercy Hospital" },
  { id: "s2", name: "North Clinic" },
];

function input(over: Partial<DiffInput>): DiffInput {
  return { target: "providers", sheetTitle: "Providers", headerRow: 1, values: [], mapping: {}, people: [], links: [], sites, ...over };
}

describe("parseSheetDate", () => {
  it("reads the formats Sheets shows", () => {
    expect(parseSheetDate("2026-03-04")).toBe("2026-03-04");
    expect(parseSheetDate("3/4/2026")).toBe("2026-03-04");
    expect(parseSheetDate("3/4/26")).toBe("2026-03-04");
    expect(parseSheetDate("Mar 4, 2026")).toBe("2026-03-04");
    expect(parseSheetDate("Wednesday, March 4, 2026")).toBe("2026-03-04");
    expect(parseSheetDate("4 March 2026")).toBe("2026-03-04");
    expect(parseSheetDate("2/30/2026")).toBeNull();
    expect(parseSheetDate("soon")).toBeNull();
  });
});

describe("diffSheet: providers", () => {
  const people = [
    { id: "p1", name: "Dr. Ana Lopez", email: "ana@mercy.org", fields: { email: "ana@mercy.org", phone: null, specialty: "ED" }, siteIds: ["s1"] },
    { id: "p2", name: "Dr. Ben Kim", email: null, fields: { email: null, phone: "555", specialty: null }, siteIds: [] },
  ];
  const mapping = { name: "Provider", email: "Email", phone: "Phone", specialty: "Specialty", sites: "Sites" };
  const values = [
    ["Directory 2026"],
    ["Provider", "Email", "Phone", "Specialty", "Sites", "Notes"],
    ["Dr. Ana Lopez", "ANA@mercy.org", "555-0100", "ED", "Mercy Hospital", "ignored"],
    ["Dr. Ben Kim", "", "555", "", "", ""],
    ["", "", "", "", "", "only notes"],
    ["Dr. New Person", "new@x.org", "", "Peds", "north clinic, Unknown Site", ""],
  ];

  it("matches by email then name, diffs only mapped non-empty cells, and flags unknown sites", () => {
    const { preview, rows } = diffSheet(input({ values, mapping, people, headerRow: 2 }));
    expect(preview.rowsRead).toBe(3);
    expect(preview.unchanged).toBe(1); // Ben: empty cells mean "leave as is"
    expect(preview.changes).toHaveLength(2);
    const [ana, created] = preview.changes;
    expect(ana!.kind).toBe("update");
    expect(ana!.entityId).toBe("p1");
    expect(ana!.changes).toEqual([{ field: "phone", label: "Phone", from: null, to: "555-0100" }]);
    expect(created!.kind).toBe("create");
    expect(created!.row).toBe(6);
    expect(rows.find((r) => r.change === created)!.values.siteIds).toEqual(["s2"]);
    expect(preview.warnings[0]).toContain("Unknown Site");
    // Unmapped columns never reach the values.
    expect(JSON.stringify(rows)).not.toContain("only notes");
  });

  it("reports linked people missing from the Sheet", () => {
    const { preview } = diffSheet(
      input({ values: values.slice(0, 3), mapping, people, headerRow: 2, links: [{ entityId: "p2", matchKey: "name:dr ben kim" }] }),
    );
    expect(preview.notInSheet).toEqual([{ entityId: "p2", name: "Dr. Ben Kim" }]);
  });

  it("gives the same key for the same change and a new one when the values move", () => {
    const a = diffSheet(input({ values, mapping, people, headerRow: 2 })).preview.changes[0]!.key;
    const b = diffSheet(input({ values, mapping, people, headerRow: 2 })).preview.changes[0]!.key;
    const moved = values.map((r) => [...r]);
    moved[2]![2] = "555-0199";
    const c = diffSheet(input({ values: moved, mapping, people, headerRow: 2 })).preview.changes[0]!.key;
    expect(a).toBe(b);
    expect(c).not.toBe(a);
  });

  it("throws when a mapped column is gone", () => {
    expect(() => diffSheet(input({ values, mapping: { ...mapping, phone: "Cell" }, people, headerRow: 2 }))).toThrow(/Cell/);
  });
});

describe("diffSheet: scribes", () => {
  const mapping = { firstName: "First", lastName: "Last", workEmail: "Work Email", startDate: "Start", lastDayAvailable: "LDA" };
  const people = [
    { id: "c1", name: "Sam Rivera", email: "sam.rivera@scribeamerica.com", fields: { workEmail: "sam.rivera@scribeamerica.com", startDate: "2025-01-06", lastDayAvailable: null }, siteIds: [] },
  ];

  it("joins first and last name, parses dates and blocks bad rows", () => {
    const values = [
      ["First", "Last", "Work Email", "Start", "LDA"],
      ["Sam", "Rivera", "Sam.Rivera@scribeamerica.com", "1/6/2025", "8/1/2027"],
      ["Jo", "Park", "", "", ""],
      ["Al", "Diaz", "not-an-email", "someday", ""],
      ["Sam", "Rivera", "sam.rivera@scribeamerica.com", "", ""],
    ];
    const { preview } = diffSheet(input({ target: "scribes", values, mapping, people }));
    const [sam, jo, al, dup] = preview.changes;
    expect(sam!.changes).toEqual([{ field: "lastDayAvailable", label: "Last Day Available", from: null, to: "2027-08-01" }]);
    expect(sam!.problems).toEqual([]);
    expect(jo!.problems).toEqual(["New scribes need a work email."]);
    expect(al!.problems).toHaveLength(2);
    expect(dup!.problems[0]).toContain("row 2");
  });
});
