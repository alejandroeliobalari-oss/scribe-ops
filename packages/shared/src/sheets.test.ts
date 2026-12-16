import { describe, expect, it } from "vitest";
import { PATIENT_HEADER_RE, columnIndex, columnLetter, parseSpreadsheetLink, spreadsheetUrl } from "./sheets";

describe("parseSpreadsheetLink", () => {
  it("reads the spreadsheet id and tab gid", () => {
    expect(parseSpreadsheetLink("https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=42")).toEqual({
      spreadsheetId: "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
      sheetId: 42,
    });
    expect(parseSpreadsheetLink("1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789")?.sheetId).toBeNull();
    expect(parseSpreadsheetLink("https://example.com")).toBeNull();
  });
});

describe("columns and cell links", () => {
  it("converts column letters both ways", () => {
    expect([0, 25, 26, 701].map(columnLetter)).toEqual(["A", "Z", "AA", "ZZ"]);
    expect(["A", "z", "AA", "ZZ", "1"].map(columnIndex)).toEqual([0, 25, 26, 701, -1]);
  });
  it("links to one cell", () => {
    expect(spreadsheetUrl("abc", 7, "C4")).toBe("https://docs.google.com/spreadsheets/d/abc/edit#gid=7&range=C4");
  });
  it("spots patient headers", () => {
    expect(["Patient name", "MRN", "DOB", "Date of Birth"].every((h) => PATIENT_HEADER_RE.test(h))).toBe(true);
    expect(["Name", "Work email", "Trained Sites", "Start date"].some((h) => PATIENT_HEADER_RE.test(h))).toBe(false);
  });
});
