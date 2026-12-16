import { describe, expect, it, beforeEach } from "vitest";
import { publish, subscribe, _resetHandlers } from "./bus";

describe("event bus", () => {
  beforeEach(() => _resetHandlers());
  it("delivers events to subscribers of that type only", async () => {
    const seen: string[] = [];
    subscribe("shift.opened", async (e) => void seen.push(`opened:${e.shiftId}`));
    subscribe("shift.filled", async (e) => void seen.push(`filled:${e.shiftId}`));
    const pending: Promise<unknown>[] = [];
    publish({ waitUntil: (p) => pending.push(p) }, { env: {} as never, orgId: "o" }, { type: "shift.opened", shiftId: "s1" });
    await Promise.all(pending);
    expect(seen).toEqual(["opened:s1"]);
  });
  it("swallows handler errors", async () => {
    subscribe("shift.opened", async () => { throw new Error("boom"); });
    const pending: Promise<unknown>[] = [];
    publish({ waitUntil: (p) => pending.push(p) }, { env: {} as never, orgId: "o" }, { type: "shift.opened", shiftId: "s1" });
    await expect(Promise.all(pending)).resolves.toBeDefined();
  });
});
