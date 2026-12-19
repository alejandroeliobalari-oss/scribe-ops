import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined }));
import { describe, expect, it } from "vitest";
import { HTTPException } from "hono/http-exception";
import { ShiftInput, TimeOffInput } from "@scribe-ops/shared";
import { WhatsAppTasksInput } from "../routes/whatsapp";
import { assertNoPatientInfo, assertUploadHasNoPatientInfo, patientInfoFromZod } from "./patient-info";

const shift = { providerId: "prv_1", siteId: "sit_1", scribeId: null, startsAt: "2026-12-18T07:00:00.000Z", endsAt: "2026-12-18T15:00:00.000Z" };

describe("patient-info guard on API inputs", () => {
  it("turns a refused Shift note into a patient_info answer naming the field", () => {
    const r = ShiftInput.safeParse({ ...shift, notes: "MRN 1234567" });
    expect(r.success).toBe(false);
    const body = patientInfoFromZod(r.error!);
    expect(body).toMatchObject({ error: "patient_info", fields: ["notes"] });
    expect(body!.findings[0]!.kind).toBe("record_number");
  });

  it("leaves other validation errors alone", () => {
    const r = ShiftInput.safeParse({ ...shift, startsAt: "nope" });
    expect(patientInfoFromZod(r.error!)).toBeNull();
  });

  it("covers time off reasons, coverage notes and pasted WhatsApp messages", () => {
    expect(TimeOffInput.safeParse({ startDate: "2027-01-02", endDate: "2027-01-03", reason: "DOB 1/2/1960" }).success).toBe(false);
    expect(TimeOffInput.safeParse({ startDate: "2027-01-02", endDate: "2027-01-03", reason: "Family trip" }).success).toBe(true);
    expect(WhatsAppTasksInput.safeParse({ text: "Can someone take my Tue shift with Dr. Lee?" }).success).toBe(true);
    expect(WhatsAppTasksInput.safeParse({ text: "pt Jane Doe 1/2/1950 needs follow-up" }).success).toBe(false);
  });

  it("assertNoPatientInfo throws 422 for block-level text only", () => {
    expect(() => assertNoPatientInfo({ note: "Dr. Lee runs late" })).not.toThrow();
    expect(() => assertNoPatientInfo({ note: "67 yo F" })).not.toThrow();
    try {
      assertNoPatientInfo({ note: "SSN 123-45-6789" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(HTTPException);
      expect((e as HTTPException).status).toBe(422);
    }
  });

  it("checks upload names and readable text", async () => {
    await expect(assertUploadHasNoPatientInfo(new File(["Prefers short notes"], "Dr Lee prefs.txt", { type: "text/plain" }))).resolves.toBeUndefined();
    await expect(assertUploadHasNoPatientInfo(new File(["name,dob\nJane Doe,1/2/1950"], "list.csv", { type: "text/csv" }))).rejects.toBeInstanceOf(HTTPException);
    await expect(assertUploadHasNoPatientInfo(new File(["%PDF"], "MRN 1234567.pdf", { type: "application/pdf" }))).rejects.toBeInstanceOf(HTTPException);
  });
});
