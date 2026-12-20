import { describe, expect, it } from "vitest";
import { clientModeOf, removeClientLevelProblem } from "./structure";

/** Companies with or without clients (docs/adr/0067). */
const client = { anchor: "client" as const };
const division = { anchor: "division" as const };

describe("who a company schedules staff for", () => {
  it("reads the answer from the shape", () => {
    expect(clientModeOf([division], [])).toBe("own");
    expect(clientModeOf([client, division], [])).toBe("clients");
    expect(clientModeOf([client, division], [{ internal: false }])).toBe("clients");
    expect(clientModeOf([client, division], [{ internal: true }])).toBe("both");
    expect(clientModeOf([client, division], [{ internal: true }, { internal: false }])).toBe("both");
  });

  it("stops using clients only when no two real clients would mix", () => {
    expect(removeClientLevelProblem([])).toBeNull();
    expect(removeClientLevelProblem([{ name: "Mercy", internal: false }])).toBeNull();
    expect(removeClientLevelProblem([{ name: "Ours", internal: true }, { name: "North", internal: true }])).toBeNull();
    expect(removeClientLevelProblem([{ name: "Ours", internal: true }, { name: "Mercy", internal: false }])).toMatch(/^Mercy and Ours are separate clients/);
    expect(removeClientLevelProblem("ABCDEF".split("").map((n) => ({ name: n, internal: false })))).toMatch(/A, B, C, D and 2 more/);
  });
});
