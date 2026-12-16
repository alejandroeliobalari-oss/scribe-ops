import { describe, expect, it } from "vitest";
import type { TabReading } from "@scribe-ops/shared";
import { buildPreview, type ExistingRecord, type TabInput } from "./diff";
import { aiReading, rulesReading, sampleText, verifyReading } from "./reading";
import { parseSheetDate } from "./values";

const ROSTER = [
  ["Scribe roster - updated weekly"],
  ["First Name", "Last Name", "SA Email", "Personal Email", "Cell", "Start Date", "LDA", "Trained Sites", "Patient MRN"],
  ["Sam", "Rivera", "Sam.Rivera@scribeamerica.com", "sam.r@gmail.com", "555-0101", "1/6/2025", "8/1/2027", "North Clinic", "123456"],
  ["Jo", "Park", "jo.park@scribeamerica.com", "", "555-0102", "", "", "North Clinic, Lakeside ED", "987654"],
  ["", "", "", "", "", "", "", "", "555"],
  ["Al", "Diaz", "not-an-email", "", "", "someday", "", "", ""],
];
const PROVIDERS = [
  ["Provider", "Email", "Specialty", "Site"],
  ["Dr. Ana Lopez", "ana@mercy.org", "ED", "Lakeside ED"],
];

function reading(over: Partial<TabReading>): TabReading {
  return { sourceId: "src1", spreadsheetTitle: "Roster", sheetId: 1, title: "Scribes", position: 0, kind: "scribes", headerRow: 1, columns: [], by: "rules", note: "", excluded: false, warnings: [], ...over };
}

describe("parseSheetDate", () => {
  it("reads the formats Sheets shows", () => {
    expect(parseSheetDate("3/4/2026")).toBe("2026-03-04");
    expect(parseSheetDate("Mar 4, 2026")).toBe("2026-03-04");
    expect(parseSheetDate("2026-03-04")).toBe("2026-03-04");
    expect(parseSheetDate("2/30/2026")).toBeNull();
  });
});

describe("Tab Readings", () => {
  it("never sends patient-looking columns to the AI", () => {
    const text = sampleText(ROSTER);
    expect(text).toContain('A="Sam"');
    expect(text).not.toContain("123456");
  });

  it("reads a roster by header names when the AI isn't available", () => {
    const r = rulesReading("Active Scribes", ROSTER);
    expect(r.kind).toBe("scribes");
    expect(r.headerRow).toBe(2);
    expect(r.columns.map((c) => c.field)).toEqual(["firstName", "lastName", "workEmail", "personalEmail", "phone", "startDate", "lastDayAvailable", "sites"]);
  });

  it("drops columns that don't hold up against the cells", () => {
    const v = verifyReading(
      {
        kind: "scribes",
        headerRow: 2,
        note: "",
        columns: [
          { field: "firstName", column: "A" },
          { field: "lastName", column: "B" },
          { field: "workEmail", column: "E" }, // phone numbers, not emails
          { field: "phone", column: "I" }, // Patient MRN header
          { field: "specialty", column: "C" }, // not a scribe field
          { field: "personalEmail", column: "Z" }, // no such column
        ],
      },
      ROSTER,
    );
    expect(v.kind).toBe("scribes");
    expect(v.columns.map((c) => c.field)).toEqual(["firstName", "lastName"]);
    expect(v.warnings).toHaveLength(4);
  });

  it("turns a reading without a confirmed name into other", () => {
    expect(verifyReading({ kind: "providers", headerRow: 1, note: "", columns: [{ field: "email", column: "B" }] }, PROVIDERS).kind).toBe("other");
    expect(verifyReading({ kind: "providers", headerRow: 40, note: "", columns: [] }, PROVIDERS).kind).toBe("other");
  });

  it("parses the AI's JSON answer", async () => {
    const fake = { run: async () => ({ response: { kind: "providers", headerRow: 1, note: "Provider list", columns: [{ field: "name", column: "a" }] } }) };
    expect(await aiReading(fake, "Providers", PROVIDERS)).toEqual({ kind: "providers", headerRow: 1, note: "Provider list", columns: [{ field: "name", column: "A" }] });
  });

  it("asks for at least one column, note first (the live model returns none otherwise)", async () => {
    let schema: { properties: Record<string, { minItems?: number }> } | undefined;
    const spy = {
      run: async (_m: string, input: Record<string, unknown>) => {
        schema = (input.response_format as { json_schema: typeof schema }).json_schema;
        return { response: { note: "", kind: "other", headerRow: 1, columns: [] } };
      },
    };
    await aiReading(spy, "Providers", PROVIDERS);
    expect(schema?.properties.columns?.minItems).toBe(1);
    expect(Object.keys(schema!.properties)[0]).toBe("note");
  });
});

describe("buildPreview", () => {
  const scribeTab: TabInput = { spreadsheetId: "ss1", values: ROSTER, reading: reading({ ...rulesReading("Active Scribes", ROSTER), sourceId: "src1", sheetId: 1, title: "Scribes" } as TabReading) };
  const providerTab: TabInput = {
    spreadsheetId: "ss1",
    values: PROVIDERS,
    reading: reading({ kind: "providers", sheetId: 2, title: "Providers", columns: [{ field: "name", column: "A", header: "Provider" }, { field: "email", column: "B", header: "Email" }, { field: "specialty", column: "C", header: "Specialty" }, { field: "sites", column: "D", header: "Site" }] }),
  };
  const existing: Record<"sites" | "providers" | "scribes", ExistingRecord[]> = {
    sites: [{ id: "site_n", name: "North Clinic", email: null, fields: { address: null }, siteIds: [] }],
    providers: [],
    scribes: [
      { id: "scr_1", name: "Sam Rivera", email: "sam.rivera@scribeamerica.com", fields: { workEmail: "sam.rivera@scribeamerica.com", personalEmail: "sam.r@gmail.com", phone: "555-0101", startDate: "2025-01-06", lastDayAvailable: null }, siteIds: ["site_n"] },
      { id: "scr_2", name: "Gone Person", email: "gone@scribeamerica.com", fields: {}, siteIds: [] },
    ],
  };

  const run = () =>
    buildPreview({
      tabs: [scribeTab, providerTab],
      existing,
      links: [{ sourceId: "src1", sheetId: 1, target: "scribes", entityId: "scr_2", matchKey: "email:gone@scribeamerica.com" }],
      checkedAt: "2026-12-16T00:00:00Z",
    });

  it("gives every value its cell, proposes unknown sites, and flags people gone from the Sheet", () => {
    const { preview, plan } = run();
    const sam = preview.changes.find((c) => c.name === "Sam Rivera")!;
    expect(sam.changes).toEqual([
      expect.objectContaining({ field: "lastDayAvailable", to: "2027-08-01", source: expect.objectContaining({ sheetTitle: "Scribes", cell: "G3", url: expect.stringContaining("gid=1&range=G3") }) }),
    ]);
    const lakeside = preview.changes.find((c) => c.target === "sites")!;
    expect(lakeside).toMatchObject({ kind: "create", name: "Lakeside ED" });
    const jo = preview.changes.find((c) => c.name === "Jo Park")!;
    expect(jo.changes.find((f) => f.field === "sites")!.to).toBe("North Clinic, Lakeside ED (new)");
    const al = preview.changes.find((c) => c.name === "Al Diaz")!;
    expect(al.problems).toHaveLength(3); // bad email, bad date, no work email
    expect(preview.notInSheet).toEqual([{ target: "scribes", entityId: "scr_2", name: "Gone Person" }]);
    expect(preview.recordsRead).toEqual({ sites: 0, providers: 1, scribes: 3 });
    // Nothing from the MRN column reaches a plan.
    expect(JSON.stringify(plan)).not.toContain("123456");
    // Sites are planned before the people that reference them.
    expect(plan.findIndex((p) => p.target === "sites")).toBeLessThan(plan.findIndex((p) => p.target === "scribes"));
  });

  it("merges a person found on two tabs and blocks disagreeing values", () => {
    const second: TabInput = {
      spreadsheetId: "ss1",
      values: [
        ["Name", "Work email", "Cell"],
        ["Sam Rivera", "sam.rivera@scribeamerica.com", "555-9999"],
      ],
      reading: reading({ sheetId: 3, title: "Site B", columns: [{ field: "name", column: "A", header: "Name" }, { field: "workEmail", column: "B", header: "Work email" }, { field: "phone", column: "C", header: "Cell" }] }),
    };
    const { preview } = buildPreview({ tabs: [scribeTab, second], existing, links: [], checkedAt: "x" });
    const sam = preview.changes.find((c) => c.name === "Sam Rivera")!;
    expect(sam.sources.map((s) => `${s.sheetTitle}!${s.cell}`)).toEqual(["Scribes!A3", "Site B!A2"]);
    expect(sam.problems[0]).toContain('"555-0101" in Scribes!E3 and "555-9999" in Site B!C2');
  });

  it("keeps change keys stable until the Sheet changes", () => {
    expect(run().preview.changes.map((c) => c.key)).toEqual(run().preview.changes.map((c) => c.key));
  });
});
