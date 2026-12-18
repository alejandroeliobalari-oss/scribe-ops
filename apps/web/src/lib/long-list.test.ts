import { describe, expect, it } from "vitest";
import { windowRange } from "./long-list";

describe("windowRange (PRF4)", () => {
  it("draws the rows on screen plus a margin", () => {
    // List starts 100px below the top of an 800px window, rows 40px: rows 0..18 show.
    expect(windowRange({ count: 500, rowHeight: 40, listTop: 100, viewportHeight: 800 })).toEqual({ start: 0, end: 28 });
  });
  it("follows the scroll", () => {
    // Scrolled so the list's top is 4000px above the window: row 100 is at the top.
    expect(windowRange({ count: 500, rowHeight: 40, listTop: -4000, viewportHeight: 800 })).toEqual({ start: 90, end: 130 });
  });
  it("stops at the ends", () => {
    expect(windowRange({ count: 500, rowHeight: 40, listTop: -40000, viewportHeight: 800 })).toEqual({ start: 500, end: 500 });
    expect(windowRange({ count: 5, rowHeight: 40, listTop: 2000, viewportHeight: 800 })).toEqual({ start: 0, end: 0 });
  });
});
