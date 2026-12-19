import { describe, expect, it } from "vitest";
import { continueList, insertLink, parseChat, plainChat, toggleList, toggleMark } from "./chat-format";

describe("parseChat", () => {
  it("reads the inline marks", () => {
    expect(parseChat("a **b** *c* _d_ ~e~ ~~f~~ `g`")).toEqual([
      {
        t: "p",
        lines: [
          [
            { t: "text", v: "a " },
            { t: "b", c: [{ t: "text", v: "b" }] },
            { t: "text", v: " " },
            { t: "b", c: [{ t: "text", v: "c" }] },
            { t: "text", v: " " },
            { t: "i", c: [{ t: "text", v: "d" }] },
            { t: "text", v: " " },
            { t: "s", c: [{ t: "text", v: "e" }] },
            { t: "text", v: " " },
            { t: "s", c: [{ t: "text", v: "f" }] },
            { t: "text", v: " " },
            { t: "code", v: "g" },
          ],
        ],
      },
    ]);
  });

  it("leaves words with underscores, sums and lone marks alone", () => {
    for (const s of ["snake_case_name", "2*3*4", "a * b", "price ~ 5", "**", "_ x _"]) {
      expect(plainChat(s)).toBe(s);
      expect(parseChat(s)[0]).toEqual({ t: "p", lines: [[{ t: "text", v: s }]] });
    }
  });

  it("nests marks and keeps code as typed", () => {
    expect(parseChat("*bold _and italic_*")[0]).toEqual({
      t: "p",
      lines: [[{ t: "b", c: [{ t: "text", v: "bold " }, { t: "i", c: [{ t: "text", v: "and italic" }] }] }]],
    });
    expect(parseChat("`*not bold*`")[0]).toEqual({ t: "p", lines: [[{ t: "code", v: "*not bold*" }]] });
  });

  it("makes links, and leaves the full stop after one", () => {
    expect(parseChat("see https://example.com/a_b. ok")[0]).toEqual({
      t: "p",
      lines: [
        [
          { t: "text", v: "see " },
          { t: "link", href: "https://example.com/a_b", c: [{ t: "text", v: "https://example.com/a_b" }] },
          { t: "text", v: ". ok" },
        ],
      ],
    });
    expect(parseChat("[the form](https://x.org/f)")[0]).toEqual({ t: "p", lines: [[{ t: "link", href: "https://x.org/f", c: [{ t: "text", v: "the form" }] }]] });
    // Only web links: anything else stays text.
    expect(plainChat("[x](javascript:alert(1))")).toBe("[x](javascript:alert(1))");
  });

  it("reads lists, quotes and code blocks", () => {
    const blocks = parseChat("Today:\n- one\n- two\n3. three\n4) four\n> said\n```\nconst a = *b*;\n```\nend");
    expect(blocks.map((b) => b.t)).toEqual(["p", "ul", "ol", "quote", "pre", "p"]);
    expect(blocks[2]).toMatchObject({ t: "ol", start: 3 });
    expect(blocks[4]).toEqual({ t: "pre", v: "const a = *b*;" });
  });

  it("keeps an unclosed ``` as text", () => {
    expect(plainChat("```oops")).toBe("```oops");
  });
});

describe("plainChat", () => {
  it("drops the marks", () => {
    expect(plainChat("**Shift** at _9_\n- a\n1. b\n[form](https://x.org)")).toBe("Shift at 9\n• a\n1. b\nform");
  });
});

describe("composer edits", () => {
  it("wraps and unwraps a selection", () => {
    const on = toggleMark({ text: "say hi now", start: 4, end: 6 }, "bold");
    expect(on).toEqual({ text: "say **hi** now", start: 6, end: 8 });
    expect(toggleMark(on, "bold")).toEqual({ text: "say hi now", start: 4, end: 6 });
    expect(toggleMark({ text: "say **hi** now", start: 4, end: 10 }, "bold")).toEqual({ text: "say hi now", start: 4, end: 6 });
  });

  it("keeps spaces outside the marks and puts the caret inside an empty pair", () => {
    expect(toggleMark({ text: "a hi b", start: 1, end: 5 }, "italic")).toEqual({ text: "a _hi_ b", start: 3, end: 5 });
    expect(toggleMark({ text: "ab", start: 1, end: 1 }, "code")).toEqual({ text: "a``b", start: 2, end: 2 });
  });

  it("adds a link", () => {
    expect(insertLink({ text: "see here", start: 4, end: 8 }, "here", "https://x.org")).toEqual({ text: "see [here](https://x.org)", start: 25, end: 25 });
    expect(insertLink({ text: "", start: 0, end: 0 }, "", "https://x.org")).toEqual({ text: "https://x.org", start: 13, end: 13 });
  });

  it("turns lines into a list and back", () => {
    const on = toggleList({ text: "a\nb", start: 0, end: 3 }, "ol");
    expect(on.text).toBe("1. a\n2. b");
    expect(toggleList(on, "ol").text).toBe("a\nb");
    expect(toggleList({ text: "x", start: 1, end: 1 }, "ul")).toEqual({ text: "- x", start: 3, end: 3 });
  });

  it("carries a list on to the next line, and ends it on an empty item", () => {
    expect(continueList({ text: "- a", start: 3, end: 3 })).toEqual({ text: "- a\n- ", start: 6, end: 6 });
    expect(continueList({ text: "1. a", start: 4, end: 4 })).toEqual({ text: "1. a\n2. ", start: 8, end: 8 });
    expect(continueList({ text: "- a\n- ", start: 6, end: 6 })).toEqual({ text: "- a\n", start: 4, end: 4 });
    expect(continueList({ text: "plain", start: 5, end: 5 })).toBeNull();
  });
});
