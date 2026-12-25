import { describe, expect, it } from "vitest";
import { db } from "./client";

describe("db()", () => {
  it("doesn't read every table's definition on each call", () => {
    // Passing the schema to drizzle() does that, and db() is called many times in every request.
    const d = db({} as D1Database);
    expect((d as unknown as { _: { fullSchema?: unknown } })._.fullSchema ?? {}).toEqual({});
  });
});
