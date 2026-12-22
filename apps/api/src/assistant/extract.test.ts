import { describe, expect, it } from "vitest";
import { buildPrompt, extractSuggestions, readResponse, type AiRunner, type Sender } from "./extract";

const scribe: Sender = {
  type: "scribe",
  scribeId: "scr_1",
  name: "Sam Rivera",
  lastDayAvailable: null,
  myShifts: [{ id: "shf_mine", label: "Tue Jan 5, 13:00-22:00 · North Clinic · Dr. Avery Lin" }],
  openShifts: [{ id: "shf_open", label: "Wed Jan 6, 07:00-19:00 · Central Hospital ED · Dr. Jordan Patel" }],
  ldaRequestSentRecently: true,
};
const provider: Sender = {
  type: "provider",
  providerId: "prv_1",
  name: "Dr. Avery Lin",
  email: "lin@example.com",
  phone: "555-0100",
  upcomingShifts: [{ id: "shf_mine", label: "Tue Jan 5" }],
};
const email = { subject: "Re: LDA", body: "My last day will be March 14.", receivedAt: "2027-01-04T15:00:00Z", today: "2027-01-04" };
const fakeAi = (response: unknown): AiRunner & { calls: Record<string, unknown>[] } => {
  const calls: Record<string, unknown>[] = [];
  return { calls, run: async (_m, inputs) => (calls.push(inputs), { response }) };
};

describe("extractSuggestions", () => {
  it("turns an LDA reply into an lda_update about the sender, whatever id the model guesses", async () => {
    const ai = fakeAi({ suggestions: [{ kind: "lda_update", summary: "Sam confirms LDA 2027-03-14", confidence: 92, lastDayAvailable: "2027-03-14", scribeId: "scr_other" }] });
    const drafts = await extractSuggestions(ai, scribe, email, ["scribeamerica.com"]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.payload).toEqual({ kind: "lda_update", scribeId: "scr_1", lastDayAvailable: "2027-03-14" });
    expect(drafts[0]!.confidence).toBe(92);
    expect(ai.calls[0]!.response_format).toMatchObject({ type: "json_schema" });
  });

  it("maps 'not leaving' to a cleared LDA", async () => {
    const ai = fakeAi({ suggestions: [{ kind: "lda_update", summary: "Sam is staying", confidence: 80, notLeaving: true }] });
    const [d] = await extractSuggestions(ai, scribe, email, ["scribeamerica.com"]);
    expect(d!.payload).toEqual({ kind: "lda_update", scribeId: "scr_1", lastDayAvailable: null });
  });

  it("drops shift kinds that reference shifts we didn't list, and kinds the sender can't make", async () => {
    const ai = fakeAi({
      suggestions: [
        { kind: "drop_request", summary: "drop", confidence: 70, shiftId: "shf_invented" },
        { kind: "shift_request", summary: "pick up", confidence: 70, shiftId: "shf_open" },
        { kind: "provider_contact_update", summary: "x", confidence: 70, email: "a@b.com" },
      ],
    });
    const drafts = await extractSuggestions(ai, scribe, email, ["scribeamerica.com"]);
    expect(drafts.map((d) => d.payload.kind)).toEqual(["shift_request"]);
  });

  it("keeps a drop request on the sender's own shift, with call-out flag", async () => {
    const ai = fakeAi({ suggestions: [{ kind: "drop_request", summary: "Sam calls out today", confidence: 88, shiftId: "shf_mine", isCallOut: true, reason: "sick" }] });
    const [d] = await extractSuggestions(ai, scribe, email, ["scribeamerica.com"]);
    expect(d!.payload).toEqual({ kind: "drop_request", shiftId: "shf_mine", scribeId: "scr_1", reason: "sick", isCallOut: true });
  });

  it("makes provider tasks linked to the provider, and masks patient details in AI text", async () => {
    const ai = fakeAi(
      JSON.stringify({
        suggestions: [
          { kind: "create_task", summary: "Dr. Lin needs coverage Jan 12", confidence: 75, taskTitle: "Find a scribe for Dr. Lin on 2027-01-12", taskDetails: "Mentioned patient John Smith MRN 1234567", taskDueDate: "2027-01-10" },
          { kind: "create_task", summary: "duplicate kind", confidence: 10, taskTitle: "x" },
        ],
      }),
    );
    const drafts = await extractSuggestions(ai, provider, email, ["scribeamerica.com"]);
    expect(drafts).toHaveLength(1);
    const p = drafts[0]!.payload;
    expect(p.kind).toBe("create_task");
    if (p.kind !== "create_task") return;
    expect(p.task.providerId).toBe("prv_1");
    expect(p.task.dueDate).toBe("2027-01-10");
    expect(p.task.details).not.toMatch(/John|1234567/);
  });

  it("ignores contact updates that change nothing and new scribes outside the company domain", async () => {
    const ai = fakeAi({
      suggestions: [
        { kind: "provider_contact_update", summary: "same", confidence: 60, email: "LIN@example.com" },
        { kind: "new_scribe", summary: "new", confidence: 60, newScribeName: "Pat Doe", newScribeWorkEmail: "pat@gmail.com" },
      ],
    });
    expect(await extractSuggestions(ai, provider, email, ["scribeamerica.com"])).toEqual([]);
  });

  it('asks for at least one suggestion and treats "none" as nothing to propose', async () => {
    const ai = fakeAi({ suggestions: [{ kind: "none", summary: "email needs no action", confidence: 100 }] });
    expect(await extractSuggestions(ai, scribe, email, ["scribeamerica.com"])).toEqual([]);
    expect(ai.calls[0]!.response_format).toMatchObject({ json_schema: { properties: { suggestions: { minItems: 1 } } } });
  });

  it("throws on a malformed response so the caller can fall back", async () => {
    await expect(extractSuggestions(fakeAi("not json"), scribe, email, ["scribeamerica.com"])).rejects.toThrow();
  });
});

describe("buildPrompt", () => {
  it("lists only the sender's kinds and shifts, and masks the body", () => {
    const { system, user } = buildPrompt(scribe, { ...email, body: "Patient Jane Roe DOB 1/2/1960 asked about me" });
    expect(system).toContain("lda_update");
    expect(system).not.toContain("preference_note");
    expect(system).toContain("shf_open");
    expect(system).toContain("recently emailed them");
    expect(user).not.toMatch(/Jane|1960/);
  });
});

describe("readResponse", () => {
  it("accepts objects and JSON strings with surrounding text", () => {
    expect(readResponse({ response: { a: 1 } })).toEqual({ a: 1 });
    expect(readResponse({ response: 'Here: {"a":1}' })).toEqual({ a: 1 });
    expect(readResponse(null)).toBeNull();
  });
});

describe("clinic schedule emails (AI3)", () => {
  const clinic: Sender = {
    ...(provider as Extract<Sender, { type: "provider" }>),
    schedule: {
      sites: [{ id: "sit_north", name: "North Clinic" }],
      patterns: [{ id: "pat_old", label: "Mon, Wed 08:00-17:00 at North Clinic, from 2026-06-01" }],
    },
  };
  const mail = { ...email, subject: "New schedule", body: "Starting Jan 11 Dr. Lin works Tue and Thu 7am to 3:30pm instead." };

  it("proposes the new regular schedule, replacing the current one, only from listed ids", async () => {
    const ai = fakeAi({
      suggestions: [
        { kind: "schedule_change", summary: "Dr. Lin moves to Tue/Thu", confidence: 85, siteId: "sit_north", weekdays: [4, 2, 2], startTime: "7:00", endTime: "15:30", validFrom: "2027-01-11", replacesPatternId: "pat_old" },
      ],
    });
    const [d] = await extractSuggestions(ai, clinic, mail, ["scribeamerica.com"]);
    expect(d!.payload).toEqual({
      kind: "schedule_change",
      providerId: "prv_1",
      siteId: "sit_north",
      weekdays: [2, 4],
      startTime: "07:00",
      endTime: "15:30",
      validFrom: "2027-01-11",
      replacesPatternId: "pat_old",
      label: "Tue, Thu 07:00-15:30 at North Clinic from 2027-01-11",
    });
    expect(String((ai.calls[0]!.messages as { content: string }[])[0]!.content)).toContain("schedule_change");
  });

  it("drops a schedule with bad times and ignores the kind when the feature is off", async () => {
    const bad = fakeAi({ suggestions: [{ kind: "schedule_change", summary: "x", confidence: 80, siteId: "sit_north", weekdays: [2], startTime: "7am", endTime: "15:30", validFrom: "2027-01-11" }] });
    expect(await extractSuggestions(bad, clinic, mail, ["scribeamerica.com"])).toHaveLength(0);
    const off = fakeAi({ suggestions: [{ kind: "schedule_change", summary: "x", confidence: 80, siteId: "sit_north", weekdays: [2], startTime: "07:00", endTime: "15:30", validFrom: "2027-01-11" }] });
    expect(await extractSuggestions(off, provider, mail, ["scribeamerica.com"])).toHaveLength(0);
    expect(String((off.calls[0]!.messages as { content: string }[])[0]!.content)).not.toContain("schedule_change:");
  });
});
