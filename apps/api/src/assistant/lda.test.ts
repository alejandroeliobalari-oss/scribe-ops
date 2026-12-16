import { describe, expect, it } from "vitest";
import { DEFAULT_LDA_TEMPLATE, ldaRequestReason, renderLdaRequest } from "./lda";

const settings = { ldaRequestEveryWeeks: 4, ldaRequestDaysBefore: 14 };
const today = "2027-03-01";

describe("ldaRequestReason", () => {
  it("asks scribes who were never asked", () => {
    expect(ldaRequestReason({ lastDayAvailable: null, ldaConfirmedAt: null, lastSentOn: null }, settings, today)).toBe("periodic");
  });
  it("waits the cadence after a request or a confirmation", () => {
    expect(ldaRequestReason({ lastDayAvailable: null, ldaConfirmedAt: null, lastSentOn: "2027-02-10" }, settings, today)).toBeNull();
    expect(ldaRequestReason({ lastDayAvailable: null, ldaConfirmedAt: "2027-02-20T10:00:00Z", lastSentOn: "2027-01-01" }, settings, today)).toBeNull();
    expect(ldaRequestReason({ lastDayAvailable: null, ldaConfirmedAt: null, lastSentOn: "2027-02-01" }, settings, today)).toBe("periodic");
  });
  it("asks once when the LDA is within the reminder window", () => {
    const lda = "2027-03-10";
    expect(ldaRequestReason({ lastDayAvailable: lda, ldaConfirmedAt: "2027-02-25T00:00:00Z", lastSentOn: "2027-02-20" }, settings, today)).toBe("before_lda");
    expect(ldaRequestReason({ lastDayAvailable: lda, ldaConfirmedAt: null, lastSentOn: "2027-02-27" }, settings, today)).toBeNull();
  });
  it("never asks after the LDA has passed, or twice a day", () => {
    expect(ldaRequestReason({ lastDayAvailable: "2027-02-01", ldaConfirmedAt: null, lastSentOn: null }, settings, today)).toBeNull();
    expect(ldaRequestReason({ lastDayAvailable: null, ldaConfirmedAt: null, lastSentOn: today }, settings, today)).toBeNull();
  });
});

describe("renderLdaRequest", () => {
  it("fills the first name and a readable LDA", () => {
    const m = renderLdaRequest(DEFAULT_LDA_TEMPLATE, { name: "Sam Rivera", lastDayAvailable: "2027-03-14" });
    expect(m.body).toContain("Hi Sam,");
    expect(m.body).toContain("Sunday, March 14, 2027");
    expect(renderLdaRequest(DEFAULT_LDA_TEMPLATE, { name: "Sam", lastDayAvailable: null }).body).toContain("no last day on file");
  });
});
