import { describe, expect, it } from "vitest";
import { LiveEvent } from "./live";
import { readLiveEvent } from "./live-entities";

describe("readLiveEvent", () => {
  const cases: unknown[] = [
    { entity: "shift", id: "shf_1", op: "update", at: "2026-12-19T12:00:00Z" },
    { entity: "shift", id: "shf_1", op: "update", at: "x", by: { id: "usr_1", initials: "AB" } },
    { entity: "chat", id: "ch_1", op: "create", at: "x" },
    { entity: "nope", id: "x", op: "update", at: "x" },
    { entity: "shift", id: 1, op: "update", at: "x" },
    { entity: "shift", id: "x", op: "move", at: "x" },
    { entity: "shift", id: "x", op: "update" },
    { entity: "shift", id: "x", op: "update", at: "x", by: { id: "u", initials: "ABCD" } },
    { entity: "shift", id: "x", op: "update", at: "x", by: null },
    null,
    "pong",
    [],
  ];
  it.each(cases.map((c) => [JSON.stringify(c), c]))("agrees with the zod schema for %s", (_, c) => {
    const z = LiveEvent.safeParse(c);
    expect(readLiveEvent(c)).toEqual(z.success ? z.data : null);
  });
});
