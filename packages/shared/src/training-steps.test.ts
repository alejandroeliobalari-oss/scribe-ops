import { describe, expect, it } from "vitest";
import { NO_FACTS, TrainingStepInput, TrainingStepsInput, defaultScribeSteps, diffSteps, stepIdFor, stepProgress } from "./training-steps";

const steps = defaultScribeSteps({ items: ["Charting", "EHR"], needed: 3 });

describe("ScribeAmerica's default path", () => {
  it("keeps the six first-week keys, in order, for scribes", () => {
    expect(steps.filter((s) => s.who === "worker").map((s) => s.id)).toEqual(["install", "push", "phone", "handbook", "training", "meet_chief"]);
    expect(steps.find((s) => s.id === "trainer_signoff")?.signoff).toEqual({ items: ["Charting", "EHR"], needed: 3 });
    expect(TrainingStepsInput.safeParse(steps).success).toBe(true);
  });
});

describe("progress", () => {
  it("ticks what Roster can tell and keeps people's own ticks", () => {
    const p = stepProgress(steps, { handbook: "2026-12-19T10:00:00Z" }, { ...NO_FACTS, installed: true, trainingShifts: 2, fullSignoffs: 1 }, "2026-12-19", "2026-12-19");
    expect(p.find((i) => i.key === "install")).toMatchObject({ done: true, auto: true, workerCanTick: false });
    expect(p.find((i) => i.key === "handbook")).toMatchObject({ done: true, auto: false });
    expect(p.find((i) => i.key === "push")).toMatchObject({ done: false, workerCanTick: true });
    expect(p.find((i) => i.key === "book_training")).toMatchObject({ done: true, auto: true, workerCanTick: false });
    expect(p.find((i) => i.key === "trainer_signoff")).toMatchObject({ done: false, signoffs: { done: 1, needed: 3 } });
  });
  it("counts due days from the start", () => {
    const s = [TrainingStepInput.parse({ id: "a", title: "A", kind: "task", who: "worker", dueDay: 2 })];
    expect(stepProgress(s, {}, NO_FACTS, "2026-12-01", "2026-12-03")[0]).toMatchObject({ dueOn: "2026-12-03", overdue: false });
    expect(stepProgress(s, {}, NO_FACTS, "2026-12-01", "2026-12-04")[0]).toMatchObject({ overdue: true });
  });
});

describe("step rules", () => {
  it("asks for what each kind needs", () => {
    expect(TrainingStepInput.safeParse({ id: "a", title: "A", kind: "automatic", who: "worker" }).success).toBe(false);
    expect(TrainingStepInput.safeParse({ id: "a", title: "A", kind: "form_link", who: "worker", link: "/me" }).success).toBe(false);
    expect(TrainingStepInput.safeParse({ id: "a", title: "A", kind: "form_link", who: "worker", link: "https://forms.test/x" }).success).toBe(true);
    expect(TrainingStepInput.safeParse({ id: "a", title: "A", kind: "task", who: "worker", link: "javascript:alert(1)" }).success).toBe(false);
  });
  it("refuses two steps with one id", () => {
    const a = { id: "a", title: "A", kind: "task", who: "worker" } as const;
    expect(TrainingStepsInput.safeParse([a, a]).success).toBe(false);
  });
  it("makes ids from titles", () => {
    expect(stepIdFor("Read the handbook!", ["read_the_handbook"])).toBe("read_the_handbook_2");
  });
});

describe("diff", () => {
  it("names added, removed, changed and moved steps", () => {
    const [a, b, c] = steps;
    const after = [c!, { ...a!, title: "Install Roster" }, TrainingStepInput.parse({ id: "new", title: "New", kind: "task", who: "worker" })];
    const d = diffSteps([a!, b!, c!], after);
    expect(d).toEqual([
      { id: c!.id, title: c!.title, change: "moved", fields: [] },
      { id: "install", title: "Install Roster", change: "changed", fields: ["name"] },
      { id: "new", title: "New", change: "added", fields: [] },
      { id: b!.id, title: b!.title, change: "removed", fields: [] },
    ]);
  });
});
