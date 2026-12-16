import { describe, expect, it } from "vitest";
import { guessMapping, mappingProblems, parseSpreadsheetLink } from "./sheets";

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

describe("guessMapping", () => {
  it("maps common roster headers", () => {
    expect(guessMapping("scribes", ["First Name", "Last Name", "SA Email", "Personal Email", "Cell", "LDA", "Trained Sites"])).toEqual({
      firstName: "First Name",
      lastName: "Last Name",
      workEmail: "SA Email",
      personalEmail: "Personal Email",
      phone: "Cell",
      lastDayAvailable: "LDA",
      sites: "Trained Sites",
    });
    expect(guessMapping("providers", ["Provider", "Email", "Specialty"])).toEqual({ name: "Provider", email: "Email", specialty: "Specialty" });
  });
});

describe("mappingProblems", () => {
  it("needs a name and, for scribes, a work email", () => {
    expect(mappingProblems("providers", { name: "Name" })).toEqual([]);
    expect(mappingProblems("providers", { firstName: "F" })).toHaveLength(1);
    expect(mappingProblems("scribes", { name: "Name" })).toEqual(["Map Work email: it identifies each scribe."]);
  });
});
