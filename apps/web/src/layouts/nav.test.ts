import { describe, expect, it } from "vitest";
import { ADMIN_NAV, isNavActive, navFor, navItemFor, phoneTabs } from "@/routes/nav";
import { filtersOf } from "./nav-prefs";
import { looksLikeQuestion, matchParts } from "@/features/admin-tools/command-palette";

const item = (id: string) => ADMIN_NAV.find((i) => i.id === id)!;

describe("nav", () => {
  it("tells the Calendar from Regular schedules at the same address", () => {
    expect(isNavActive(item("calendar"), "/", "")).toBe(true);
    expect(isNavActive(item("calendar"), "/", "?tab=patterns")).toBe(false);
    expect(isNavActive(item("patterns"), "/", "?tab=patterns&x=1")).toBe(true);
    expect(isNavActive(item("patterns"), "/", "")).toBe(false);
  });

  it("puts a detail page under its list", () => {
    expect(navItemFor("/scribes/abc")?.id).toBe("scribes");
    expect(isNavActive(item("scribes"), "/scribes-old", "")).toBe(false);
  });

  it("shows four phone tabs: the default, or the person's own", () => {
    const { groups } = navFor(["schedule", "edit_directory", "settings", "team"]);
    const all = groups.flatMap((g) => g.items);
    expect(phoneTabs(all, null).map((i) => i.id)).toEqual(["today", "calendar", "open-shifts", "approvals"]);
    expect(phoneTabs(all, ["coverage", "today", "gone"]).map((i) => i.id)).toEqual(["coverage", "today"]);
    expect(phoneTabs(all, ["gone"]).length).toBe(4);
  });

  it("leaves out pages the role can't use", () => {
    const { groups, settings } = navFor(["schedule"]);
    const ids = groups.flatMap((g) => g.items).map((i) => i.id);
    expect(ids).not.toContain("review");
    expect(ids).not.toContain("system");
    expect(settings).toBeNull();
  });
});

describe("remembered filters", () => {
  it("keeps filters and drops one-off parts", () => {
    expect(filtersOf("?site=a&shift=b&new=1&date=2026-12-01&view=day")).toBe("?site=a&view=day");
    expect(filtersOf("?go=clock")).toBe("");
  });
});

describe("command bar", () => {
  it("marks the matching letters, ignoring case and accents", () => {
    expect(matchParts("Sam Rivera", "riv")).toEqual(["Sam ", "Riv", "era"]);
    expect(matchParts("José Núñez", "nun")).toEqual(["José ", "Núñ", "ez"]);
    expect(matchParts("Sam", "x")).toBeNull();
  });

  it("knows a question from a name", () => {
    expect(looksLikeQuestion("who works tomorrow at Northside")).toBe(true);
    expect(looksLikeQuestion("open shifts next week?")).toBe(true);
    expect(looksLikeQuestion("Sam Rivera")).toBe(false);
  });
});
