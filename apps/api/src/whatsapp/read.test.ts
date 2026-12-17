import { describe, expect, it } from "vitest";
import type { AiRunner } from "../assistant/extract";
import { buildPrompt, matchScribe, readShiftRequests, type WhatsAppContext } from "./read";

const ctx: WhatsAppContext = {
  today: "2027-01-04",
  scribes: [
    { id: "scr_sam", name: "Sam Rivera" },
    { id: "scr_sal", name: "Sal Moreno" },
    { id: "scr_jo", name: "Jo Kim" },
  ],
  openShifts: [{ id: "shf_open", label: "Fri Jan 8, 07:00-19:00 · Central Hospital ED · Dr. Jordan Patel", date: "2027-01-08" }],
  assignedShifts: [
    { id: "shf_sam", label: "Tue Jan 5, 13:00-22:00 · North Clinic · Dr. Avery Lin", date: "2027-01-05", scribeId: "scr_sam" },
    { id: "shf_jo", label: "Wed Jan 6, 08:00-16:00 · North Clinic · Dr. Avery Lin", date: "2027-01-06", scribeId: "scr_jo" },
  ],
};
const fakeAi = (response: unknown): AiRunner & { calls: Record<string, unknown>[] } => {
  const calls: Record<string, unknown>[] = [];
  return { calls, run: async (_m, inputs) => (calls.push(inputs), { response }) };
};

describe("matchScribe", () => {
  it("matches full names and unique first names, never a guess", () => {
    expect(matchScribe("sam rivera", ctx.scribes)?.id).toBe("scr_sam");
    expect(matchScribe("Jo", ctx.scribes)?.id).toBe("scr_jo");
    expect(matchScribe("Sa", ctx.scribes)).toBeNull();
    expect(matchScribe("Pat", ctx.scribes)).toBeNull();
    expect(matchScribe(null, ctx.scribes)).toBeNull();
  });
});

describe("readShiftRequests", () => {
  it("turns a pick-up request into a Task linked to the scribe and the open shift", async () => {
    const ai = fakeAi({ requests: [{ kind: "pick_up", scribeName: "Sam Rivera", shiftId: "shf_open", date: "2027-01-08", summary: "Sam can take Friday at Central" }] });
    const [t, ...rest] = await readShiftRequests(ai, "[1/4/27, 9:02 AM] Sam Rivera: I can pick up Friday at Central!", ctx);
    expect(rest).toHaveLength(0);
    expect(t).toMatchObject({ kind: "pick_up", scribeId: "scr_sam", shiftId: "shf_open", dueDate: "2027-01-08" });
    expect(t!.title).toBe("Sam Rivera wants to pick up Fri Jan 8, 07:00-19:00 · Central Hospital ED · Dr. Jordan Patel");
    expect(t!.details).toContain("Assign it from Open Shifts");
  });

  it("returns nothing for chatter (the model's 'none')", async () => {
    expect(await readShiftRequests(fakeAi({ requests: [{ kind: "none", summary: "Thanks" }] }), "thanks!", ctx)).toEqual([]);
  });

  it("ignores ids the model invented and drops someone else's shift for a drop request", async () => {
    const ai = fakeAi({
      requests: [
        { kind: "pick_up", scribeName: "Jo", shiftId: "shf_made_up", date: "2027-01-09", place: "North", summary: "Jo wants Saturday" },
        { kind: "drop", scribeName: "Sam Rivera", shiftId: "shf_jo", summary: "Sam can't make Wednesday" },
      ],
    });
    const [pick, drop] = await readShiftRequests(ai, "x", ctx);
    expect(pick).toMatchObject({ scribeId: "scr_jo", shiftId: null, dueDate: "2027-01-09" });
    expect(pick!.title).toBe("Jo Kim wants to pick up 2027-01-09 North");
    expect(pick!.details).toContain("couldn't tell which shift");
    expect(drop).toMatchObject({ kind: "drop", scribeId: "scr_sam", shiftId: null });
  });

  it("uses the sender the Admin picked when the message has no name, and keeps unknown senders unlinked", async () => {
    const ai = fakeAi({ requests: [{ kind: "drop", shiftId: "shf_sam", summary: "Can't make Tuesday" }] });
    const [t] = await readShiftRequests(ai, "can't make tuesday sorry", { ...ctx, fromScribeId: "scr_sam" });
    expect(t).toMatchObject({ scribeId: "scr_sam", shiftId: "shf_sam", dueDate: "2027-01-05" });

    const [u] = await readShiftRequests(fakeAi({ requests: [{ kind: "swap", scribeName: "Taylor", summary: "Swap?" }] }), "x", ctx);
    expect(u).toMatchObject({ scribeId: null, shiftId: null });
    expect(u!.title).toBe("Taylor wants to swap a shift");
    expect(u!.details).toContain("isn't matched to a scribe");
  });

  it("masks patient identifiers before the model sees them and in what it writes back", async () => {
    const ai = fakeAi({ requests: [{ kind: "drop", scribeName: "Sam", summary: "Sam leaving, patient John Smith MRN 1234567" }] });
    const [t] = await readShiftRequests(ai, "Sam: need to leave, patient John Smith MRN 1234567 in room 12", ctx);
    const sent = JSON.stringify(ai.calls[0]);
    expect(sent).not.toContain("John Smith");
    expect(sent).not.toContain("1234567");
    expect(t!.details).not.toContain("John Smith");
    expect(t!.details).not.toContain("1234567");
  });

  it("requires at least one item in the JSON schema, with a 'none' kind", () => {
    const ai = fakeAi({ requests: [{ kind: "none", summary: "" }] });
    return readShiftRequests(ai, "hi", ctx).then(() => {
      const schema = (ai.calls[0]!.response_format as { json_schema: { properties: { requests: { minItems: number; items: { properties: { kind: { enum: string[] } } } } } } }).json_schema;
      expect(schema.properties.requests.minItems).toBe(1);
      expect(schema.properties.requests.items.properties.kind.enum).toContain("none");
    });
  });

  it("throws on a broken response so the caller can say the AI is unavailable", async () => {
    await expect(readShiftRequests(fakeAi("not json"), "x", ctx)).rejects.toThrow();
  });

  it("names the picked sender in the prompt", () => {
    expect(buildPrompt("hi", { ...ctx, fromScribeId: "scr_jo" }).system).toContain("the messages are from Jo Kim");
  });
});
