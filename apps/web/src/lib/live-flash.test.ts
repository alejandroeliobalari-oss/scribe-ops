import { describe, expect, it, vi } from "vitest";
import { flashShift } from "./live-flash";

function fakeEl() {
  const attrs = new Map<string, string>();
  return {
    attrs,
    offsetWidth: 10,
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    removeAttribute: (k: string) => attrs.delete(k),
  };
}

describe("flashShift (MOT5)", () => {
  it("marks every element for the shift with the initials, then clears them", () => {
    vi.useFakeTimers();
    const a = fakeEl();
    const b = fakeEl();
    let asked = "";
    const root = { querySelectorAll: (sel: string) => ((asked = sel), [a, b]) } as unknown as ParentNode;
    expect(flashShift("s1", "DP", root)).toBe(2);
    expect(asked).toBe('[data-shift-id="s1"]');
    expect(a.attrs.get("data-live-flash")).toBe("DP");
    expect(b.attrs.get("data-live-flash")).toBe("DP");
    vi.advanceTimersByTime(4000);
    expect(a.attrs.has("data-live-flash")).toBe(false);
    vi.useRealTimers();
  });
});
