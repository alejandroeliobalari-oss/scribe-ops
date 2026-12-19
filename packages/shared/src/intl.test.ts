import { describe, expect, it } from "vitest";
import { dateFormat } from "./intl";

describe("dateFormat", () => {
  it("formats like a new Intl.DateTimeFormat and reuses one per shape", () => {
    const d = new Date("2026-12-19T15:30:00Z");
    const opts = { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" } as const;
    expect(dateFormat("en-US", opts).format(d)).toBe(new Intl.DateTimeFormat("en-US", opts).format(d));
    expect(dateFormat("en-US", { ...opts })).toBe(dateFormat("en-US", opts));
    expect(dateFormat("en-US", { ...opts, timeZone: "UTC" })).not.toBe(dateFormat("en-US", opts));
    expect(dateFormat().format(d)).toBe(new Intl.DateTimeFormat().format(d));
  });
});
