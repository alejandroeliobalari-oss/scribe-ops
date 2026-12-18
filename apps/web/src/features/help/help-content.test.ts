import { describe, expect, it } from "vitest";
import { ADMIN_NAV } from "@/routes/nav";
import { HELP, helpFor } from "./help-content";

// docs/design/words.md: every admin page has a How this works entry, written to the reader.
describe("help content", () => {
  it("has an entry for every page in the admin menu", () => {
    const missing = ADMIN_NAV.map((i) => i.to.split("?")[0]!).filter((path) => !helpFor(path));
    expect(missing).toEqual([]);
  });
  it("covers pages reached from a list or a link", () => {
    for (const path of ["/scribes/abc", "/business-review/client-1", "/share"]) expect(helpFor(path), path).not.toBeNull();
  });
  it("follows the word rules", () => {
    for (const [path, topic] of Object.entries(HELP)) {
      const text = [topic.summary, ...topic.points.flatMap((p) => [p.q, p.a]), ...(topic.terms ?? []).map((t) => t.meaning)].join(" ");
      expect(text, path).not.toMatch(/\bThis page (is|shows|lists)\b/);
      expect(text, path).not.toMatch(/\b(Open Shifts?|Shift Requests?|Fill Mode|First Claim|Booking Link|Site Training)\b/);
      expect(topic.summary, path).toMatch(/^[A-Z]/);
    }
  });
});
