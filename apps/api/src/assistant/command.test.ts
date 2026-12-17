import { describe, expect, it } from "vitest";
import { mentioned, runCommand, toCommandDrafts, type CommandContext } from "./command";

const ctx: CommandContext = {
  today: "2027-01-04",
  scribes: [
    { id: "scr_sam", name: "Sam Rivera" },
    { id: "scr_jordan", name: "Jordan Lee" },
  ],
  shifts: [
    { id: "shf_1", label: "Tue Jan 5, 08:00-17:00 · North Clinic · Dr. Avery Lin", scribeId: "scr_sam", scribeName: "Sam Rivera" },
    { id: "shf_2", label: "Tue Jan 12, 08:00-17:00 · North Clinic · Dr. Avery Lin", scribeId: "scr_sam", scribeName: "Sam Rivera" },
    { id: "shf_3", label: "Wed Jan 6, 08:00-17:00 · North Clinic · Dr. Avery Lin", scribeId: "scr_jordan", scribeName: "Jordan Lee" },
  ],
};

const fakeAi = (response: unknown) => ({ run: async () => ({ response }) });

describe("command bar", () => {
  it("finds the people a command names, with or without 's", () => {
    expect(mentioned(ctx.scribes, "Move Sam's Tuesday shifts to jordan").map((s) => s.id)).toEqual(["scr_sam", "scr_jordan"]);
    expect(mentioned([{ name: "Dr. Avery Lin" }], "open Avery's Friday")).toHaveLength(1);
    expect(mentioned(ctx.scribes, "open everything on Friday")).toHaveLength(0);
  });

  it("keeps only listed ids and drops shifts the target already has", () => {
    const { drafts } = toCommandDrafts(
      {
        actions: [
          { kind: "reassign", shiftIds: ["shf_1", "shf_2", "shf_3", "made_up"], toScribeId: "scr_jordan", summary: "Give Sam's Tuesdays to Jordan", confidence: 90 },
        ],
      },
      ctx,
    );
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.payload).toMatchObject({ kind: "reassign_shifts", shiftIds: ["shf_1", "shf_2"], toScribeId: "scr_jordan", toScribeName: "Jordan Lee" });
    expect(drafts[0]!.payload.shiftLabels[0]).toContain("(Sam Rivera)");
  });

  it("refuses an unknown scribe and reports 'none' as not understood", async () => {
    expect(toCommandDrafts({ actions: [{ kind: "reassign", shiftIds: ["shf_1"], toScribeId: "scr_nobody", summary: "x", confidence: 80 }] }, ctx).drafts).toHaveLength(0);
    const out = await runCommand(fakeAi({ actions: [{ kind: "none", summary: "Which Sam do you mean?", confidence: 10 }] }), ctx, "move sam somewhere");
    expect(out).toEqual({ status: "not_understood", message: "Which Sam do you mean?" });
  });

  it("opens shifts and never sends patient information to the model", async () => {
    const out = await runCommand(fakeAi({ actions: [{ kind: "open", shiftIds: ["shf_3"], summary: "Open Jordan's Wednesday", confidence: 80 }] }), ctx, "open Jordan's Wednesday");
    expect(out.status).toBe("proposed");
    if (out.status === "proposed") expect(out.drafts[0]!.payload.toScribeId).toBeNull();
    let called = false;
    const spy = { run: async () => ((called = true), { response: { actions: [] } }) };
    const blocked = await runCommand(spy, ctx, "move John Smith DOB 01/02/1960 MRN 12345678 to Jordan");
    expect(blocked.status).toBe("patient_info");
    expect(called).toBe(false);
  });
});
