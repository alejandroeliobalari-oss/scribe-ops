import { describe, expect, it } from "vitest";
import { z } from "zod";
import { blocks, checkPatientInfo, checkUpload, isTextUpload, patientSafe } from "./patient-info";

const now = new Date("2026-12-17T12:00:00Z");
const kinds = (t: string) => checkPatientInfo(t, now).map((f) => f.kind);

describe("checkPatientInfo", () => {
  it.each([
    "Dr. Lee prefers notes done by 6pm",
    "Covering for Sam Rivera on 12/18/2026",
    "+$50 bonus (per hour), precharted",
    "PT shift Monday at Mercy, call 555-123-4567",
    "Patient Portal training on Dec 20, 2026",
    "Room 12 needs a scribe from 7 to 3",
    "Sam Rivera, 2026-12-18 07:00",
    "Out sick, back on Jan 3",
    "",
  ])("lets normal Roster text through: %s", (t) => {
    expect(checkPatientInfo(t, now)).toEqual([]);
  });

  it("blocks SSNs, record numbers and dates of birth", () => {
    expect(kinds("SSN 123-45-6789")).toContain("ssn");
    expect(kinds("MRN 00123456")).toContain("record_number");
    expect(kinds("medical record #: A1234567")).toContain("record_number");
    expect(kinds("acct # 5551234")).toContain("record_number");
    expect(kinds("DOB: 3/4/1962")).toContain("birth_date");
    expect(kinds("date of birth March 4, 1962")).toContain("birth_date");
  });

  it("blocks a name next to a birth-year date, but not next to a shift date", () => {
    expect(kinds("John Smith 03/04/1962")).toEqual(["name_with_birth_date"]);
    expect(kinds("Smith, John (4 Mar 1962)")).toContain("name_with_birth_date");
    expect(kinds("Sam Rivera 12/18/2026")).toEqual([]);
    // A shift date first does not hide a birth date later on.
    expect(kinds("Sam Rivera 12/18/2026 then Jane Doe 1/2/1950")).toContain("name_with_birth_date");
  });

  it("warns on patient names, ages and birth-year dates", () => {
    const f = checkPatientInfo("pt Mary Jones 67 yo F with chest pain", now);
    expect(f.map((x) => x.kind)).toEqual(["patient_name", "age"]);
    expect(blocks(f)).toBe(false);
    expect(kinds("seen on 4/5/1971")).toEqual(["birth_year_date"]);
    expect(kinds("Patient Monday")).toEqual([]);
  });

  it("puts blocks first and never repeats a kind", () => {
    const f = checkPatientInfo("pt Mary Jones DOB 1/1/1950 MRN 1234567 MRN 7654321", now);
    expect(f[0]?.severity).toBe("block");
    expect(new Set(f.map((x) => x.kind)).size).toBe(f.length);
    expect(f.every((x) => !x.message.includes("1950"))).toBe(true);
  });
});

describe("checkUpload", () => {
  it("checks the file name and text content", () => {
    expect(blocks(checkUpload({ filename: "Dr Lee preferences.pdf" }, now))).toBe(false);
    expect(blocks(checkUpload({ filename: "MRN_1234567_note.pdf" }, now))).toBe(true);
    expect(blocks(checkUpload({ filename: "list.csv", text: "name,dob\nJane Doe,1/2/1950" }, now))).toBe(true);
  });
  it("knows which uploads can be read as text", () => {
    expect(isTextUpload("text/csv", "a.csv")).toBe(true);
    expect(isTextUpload("application/pdf", "a.pdf")).toBe(false);
    expect(isTextUpload("", "notes.md")).toBe(true);
  });
});

describe("patientSafe", () => {
  const S = z.object({ notes: patientSafe(z.string().max(500)).optional() });
  it("fails validation only on block-level findings", () => {
    expect(S.safeParse({ notes: "Dr. Lee runs late on Mondays" }).success).toBe(true);
    expect(S.safeParse({ notes: "pt Mary Jones 67 yo" }).success).toBe(true);
    expect(S.safeParse({}).success).toBe(true);
    const r = S.safeParse({ notes: "MRN 1234567" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(["notes"]);
  });
});
