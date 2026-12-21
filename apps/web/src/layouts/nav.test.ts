import { describe, expect, it } from "vitest";
import { ADMIN_NAV, ADMIN_NAV_GROUPS, foldLessUsed, isMenuActive, isNavActive, LESS_USED_LABEL, menuCount, navFor, navItemFor, navPages, phoneTabs } from "@/routes/nav";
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
    const all = navPages(groups);
    expect(phoneTabs(all, null).map((i) => i.id)).toEqual(["today", "calendar", "coverage", "approvals"]);
    expect(phoneTabs(all, ["coverage", "today", "gone"]).map((i) => i.id)).toEqual(["coverage", "today"]);
    expect(phoneTabs(all, ["gone"]).length).toBe(4);
  });

  it("leaves out pages the role can't use", () => {
    const { groups, settings } = navFor(["schedule"]);
    const ids = navPages(groups).map((i) => i.id);
    expect(ids).not.toContain("review");
    expect(ids).not.toContain("system");
    expect(ids).not.toContain("activity");
    expect(settings).toBeNull();
  });
});

describe("simpler menu (EVE1)", () => {
  const full = navFor(["schedule", "edit_directory", "settings", "team"]).groups;
  const entries = (gs: typeof full) => gs.flatMap((g) => g.items);

  it("has 16 entries and still reaches every page", () => {
    expect(entries(ADMIN_NAV_GROUPS)).toHaveLength(16);
    const ids = ADMIN_NAV.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain("open-shifts"); // issue #60: a Coverage tab now
    for (const id of ["review", "change-requests", "people", "training", "meetings", "organization", "templates", "reports", "activity", "import", "sheets", "time-cards", "attendance", "patterns", "leadership"]) expect(ids).toContain(id);
  });

  it("lights an entry on its section pages, and finds the closest page", () => {
    const approvals = entries(full).find((i) => i.id === "approvals")!;
    expect(isMenuActive(approvals, "/review", "")).toBe(true);
    expect(isNavActive(approvals, "/review", "")).toBe(false);
    expect(navItemFor("/", "?tab=patterns")?.id).toBe("patterns");
    expect(navItemFor("/clients/abc/dashboard")?.id).toBe("clients");
  });

  it("adds up an entry's badges", () => {
    const approvals = entries(full).find((i) => i.id === "approvals")!;
    expect(menuCount(approvals, { approvals: 2, review: 3, change_requests: 1, coverage: 9 })).toBe(6);
  });

  it("lets a section lead the entry when its own page is out of reach", () => {
    // Someone with the team permission but not settings: Activity leads "System and data".
    const sys = entries(navFor(["schedule", "team"]).groups).find((i) => i.menuLabel === "System and data")!;
    expect(sys.id).toBe("activity");
    expect(sys.sections).toEqual([]);
  });

  it("moves entries a role never opened to Less used, keeping daily work, pins and the current page", () => {
    expect(foldLessUsed(full, null)).toBe(full);
    const folded = foldLessUsed(full, new Set(["review", "scribes"]), new Set(["sites"]));
    const last = folded[folded.length - 1]!;
    expect(last.label).toBe(LESS_USED_LABEL);
    const moved = last.items.map((i) => i.id);
    expect(moved).toContain("leadership");
    expect(moved).not.toContain("coverage");
    expect(moved).not.toContain("today");
    expect(moved).not.toContain("scribes");
    expect(moved).not.toContain("sites");
    expect(entries(folded)).toHaveLength(entries(full).length);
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

describe("menu words (docs/adr/0066)", () => {
  it("names directory pages with the company's words, keeping ids and addresses", async () => {
    const { kitWords, PERMISSIONS } = await import("@scribe-ops/shared");
    const { groups } = navFor([...PERMISSIONS], {}, kitWords("medical_assistants"));
    const pages = navPages(groups);
    const byId = (id: string) => pages.find((p) => p.id === id)!;
    expect(byId("scribes")).toMatchObject({ label: "Medical assistants", to: "/scribes" });
    expect(byId("sites").label).toBe("Clinics");
    expect(byId("scribe-portal").label).toBe("Medical assistant portal");
    expect(navFor([...PERMISSIONS], {}).groups.flatMap((g) => g.items).find((i) => i.id === "scribes")!.label).toBe("Scribes");
  });
});

describe("companies without clients (docs/adr/0070)", () => {
  it("drops the Clients page and lets Organization lead under its own name", () => {
    const pages = (noClients: boolean) => navPages(navFor(["schedule", "edit_directory", "settings", "team"], {}, undefined, noClients).groups);
    expect(pages(false).map((i) => i.id)).toContain("clients");
    const without = navFor(["schedule", "edit_directory", "settings", "team"], {}, undefined, true).groups.flatMap((g) => g.items);
    expect(navPages([{ items: without }]).map((i) => i.id)).not.toContain("clients");
    const org = without.find((i) => i.id === "organization")!;
    expect(org.label).toBe("Organization");
    expect(org.menuLabel).toBeUndefined();
    expect(pages(true).length).toBe(pages(false).length - 1);
  });
});
