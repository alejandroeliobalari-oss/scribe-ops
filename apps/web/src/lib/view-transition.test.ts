import { describe, expect, it } from "vitest";
import { transitionTarget } from "./view-transition";

const here = { origin: "https://roster.test", pathname: "/scribes" };
const click = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false };
const link = (href: string, opts: { target?: string; download?: boolean; optOut?: boolean; plain?: boolean } = {}) => ({
  href: new URL(href, here.origin).href,
  target: opts.target ?? "",
  hasAttribute: (n: string) => n === "download" && !!opts.download,
  closest: (sel: string) => (sel.includes("no-transition") ? (opts.optOut ? {} : null) : opts.plain ? null : {}),
});

describe("transitionTarget (MOT2)", () => {
  it("animates a plain click to another page", () => {
    expect(transitionTarget(link("/scribes/s1?section=work"), click, here)).toBe("/scribes/s1?section=work");
  });
  it("leaves the same page, other sites, new tabs and downloads alone", () => {
    expect(transitionTarget(link("/scribes#work"), click, here)).toBeNull();
    expect(transitionTarget(link("https://example.com/x"), click, here)).toBeNull();
    expect(transitionTarget(link("/today", { target: "_blank" }), click, here)).toBeNull();
    expect(transitionTarget(link("/export.csv", { download: true }), click, here)).toBeNull();
    expect(transitionTarget(link("/today", { optOut: true }), click, here)).toBeNull();
    // Only links that opt in (data-vt or inside data-vt-scope): table rows handle their own clicks.
    expect(transitionTarget(link("/today", { plain: true }), click, here)).toBeNull();
  });
  it("leaves modified and already-handled clicks alone", () => {
    expect(transitionTarget(link("/today"), { ...click, metaKey: true }, here)).toBeNull();
    expect(transitionTarget(link("/today"), { ...click, button: 1 }, here)).toBeNull();
    expect(transitionTarget(link("/today"), { ...click, defaultPrevented: true }, here)).toBeNull();
  });
});
