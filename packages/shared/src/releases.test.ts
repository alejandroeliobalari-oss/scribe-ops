import { describe, expect, it } from "vitest";
import { RELEASES, unseenReleases, type Release } from "./releases";

const rs: Release[] = [
  { id: "2027-01-10", title: "B", items: [{ for: "scribes", text: "s" }, { for: "managers", text: "m" }] },
  { id: "2027-01-02", title: "A", items: [{ for: "managers", text: "m only" }] },
];

describe("unseenReleases", () => {
  it("shows only what's newer than the last one seen, for the person's audience", () => {
    expect(unseenReleases("managers", "2027-01-02", rs).map((r) => r.id)).toEqual(["2027-01-10"]);
    expect(unseenReleases("scribes", "2027-01-01", rs).map((r) => r.id)).toEqual(["2027-01-10"]);
    expect(unseenReleases("scribes", "2027-01-01", rs)[0]!.items).toEqual([{ for: "scribes", text: "s" }]);
    expect(unseenReleases("managers", "2027-01-10", rs)).toEqual([]);
  });
  it("shows someone new only the latest release", () => {
    expect(unseenReleases("managers", null, rs).map((r) => r.id)).toEqual(["2027-01-10"]);
  });
  it("keeps releases newest first", () => {
    const ids = RELEASES.map((r) => r.id);
    expect([...ids].sort().reverse()).toEqual(ids);
  });
});
