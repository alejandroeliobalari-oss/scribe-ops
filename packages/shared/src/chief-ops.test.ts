import { describe, expect, it } from "vitest";
import { DEFAULT_CHIEF_OPS_SETTINGS as S, callListText, countRisks, onCallDateAt, riskSummary, shiftRisks, type RiskFacts } from "./chief-ops";

// 2027-01-04 is a Monday. New York is UTC-5 in January.
const at = (local: string) => new Date(`${local}-05:00`);

describe("onCallDateAt", () => {
  it("is null in office hours on an office day", () => {
    expect(onCallDateAt(at("2027-01-04T09:00:00"), S, "America/New_York")).toBeNull();
    expect(onCallDateAt(at("2027-01-04T16:59:00"), S, "America/New_York")).toBeNull();
  });
  it("belongs to that evening after closing", () => {
    expect(onCallDateAt(at("2027-01-04T17:00:00"), S, "America/New_York")).toBe("2027-01-04");
    expect(onCallDateAt(at("2027-01-04T23:30:00"), S, "America/New_York")).toBe("2027-01-04");
  });
  it("belongs to the evening before, before opening", () => {
    expect(onCallDateAt(at("2027-01-05T02:00:00"), S, "America/New_York")).toBe("2027-01-04");
    expect(onCallDateAt(at("2027-01-05T07:59:00"), S, "America/New_York")).toBe("2027-01-04");
  });
  it("covers weekends all day", () => {
    expect(onCallDateAt(at("2027-01-09T12:00:00"), S, "America/New_York")).toBe("2027-01-09"); // Saturday noon
    expect(onCallDateAt(at("2027-01-10T06:00:00"), S, "America/New_York")).toBe("2027-01-09"); // Sunday 6 am: Saturday's night
    expect(onCallDateAt(at("2027-01-10T10:00:00"), S, "America/New_York")).toBe("2027-01-10"); // Sunday daytime
  });
});

const base: RiskFacts = { status: "assigned", hasScribe: true, scribeShiftCount: 40, providerPriorShifts: 30, isTraining: false, weekHours: 32, weeklyLimit: 40, confirmed: true };

describe("shiftRisks", () => {
  it("finds nothing on an ordinary shift", () => {
    expect(shiftRisks(base, S)).toEqual([]);
  });
  it("flags each risk", () => {
    expect(shiftRisks({ ...base, status: "open", hasScribe: false, scribeShiftCount: null }, S)).toEqual(["open"]);
    expect(shiftRisks({ ...base, confirmed: false }, S)).toEqual(["unconfirmed"]);
    expect(shiftRisks({ ...base, scribeShiftCount: 4 }, S)).toEqual(["new_scribe"]);
    expect(shiftRisks({ ...base, scribeShiftCount: 5 }, S)).toEqual([]);
    expect(shiftRisks({ ...base, providerPriorShifts: 0 }, S)).toEqual(["first_day"]);
    expect(shiftRisks({ ...base, isTraining: true }, S)).toEqual(["training"]);
    expect(shiftRisks({ ...base, weekHours: 44 }, S)).toEqual(["overtime"]);
  });
  it("doesn't ask an open shift to be confirmed, and ignores cancelled ones", () => {
    expect(shiftRisks({ ...base, status: "open", hasScribe: false, confirmed: false }, S)).toEqual(["open"]);
    expect(shiftRisks({ ...base, status: "cancelled", providerPriorShifts: 0 }, S)).toEqual([]);
  });
  it("treats confirmations switched off (null) as no risk", () => {
    expect(shiftRisks({ ...base, confirmed: null }, S)).toEqual([]);
  });
});

describe("riskSummary", () => {
  it("lists only what's there, in a fixed order", () => {
    const counts = countRisks([{ risks: ["new_scribe", "unconfirmed"] }, { risks: ["open"] }, { risks: ["open"] }]);
    expect(riskSummary(counts)).toBe("2 still open, 1 not confirmed, 1 new scribe");
    expect(riskSummary(countRisks([]))).toBe("");
  });
});

describe("callListText", () => {
  it("asks plainly", () => {
    expect(callListText("Drew", "Thu, Dec 18, 8:00 AM to 4:00 PM, Dr. Okafor at Central")).toBe("Hi Drew, can you cover Thu, Dec 18, 8:00 AM to 4:00 PM, Dr. Okafor at Central? Please reply to let me know.");
  });
});
