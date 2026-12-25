import { describe, expect, it } from "vitest";
import { SETTINGS_INDEX, searchSettings, settingsHref } from "./settings-index";

// Card files per Settings page, read as text so a new card title can't be left out of search (EVE6).
const SOURCES = import.meta.glob(
  [
    "../team/team-settings.tsx",
    "../structure/structure-settings.tsx",
    "../roles/roles-settings.tsx",
    "../availability/schedule-settings-card.tsx",
    "../open-shifts/coverage-settings-card.tsx",
    "../chief-ops/settings-card.tsx",
    "../availability/time-off-admin.tsx",
    "../payroll/settings.tsx",
    "../attendance/settings-card.tsx",
    "../talent/settings-card.tsx",
    "../notifications/messaging-settings-card.tsx",
    "../scribe-portal/settings-card.tsx",
    "../reports/report-settings-card.tsx",
    "../admin-tools/rules-card.tsx",
    "../platform/security-settings.tsx",
    "../training-steps/settings-card.tsx",
    "../shift-rules/settings-card.tsx",
    "../company/time-zone-card.tsx",
    "./company.tsx",
  ],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

describe("settings search index", () => {
  it("lists every card title on a Settings page", () => {
    const all = new Set(SETTINGS_INDEX.flatMap((p) => p.terms));
    expect(Object.keys(SOURCES)).toHaveLength(19);
    // In the same file as a Settings card, but shown on the Time off page.
    const elsewhere = new Set(["Blackout dates"]);
    const missing: string[] = [];
    for (const [file, src] of Object.entries(SOURCES)) {
      for (const m of src.matchAll(/<CardTitle[^>]*>\s*([^<{]+?)\s*<\/CardTitle>/g)) {
        const title = m[1]!.replace(/\s+/g, " ");
        if (!all.has(title) && !elsewhere.has(title)) missing.push(`${file}: ${title}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("finds a field by any of its words and links to it", () => {
    const hits = searchSettings(SETTINGS_INDEX, "idle sign");
    expect(hits[0]?.page.id).toBe("security");
    expect(hits[0]?.term).toBe("Idle sign-out");
    expect(settingsHref("security", "Idle sign-out")).toBe("/settings?page=security&find=Idle%20sign-out");
    expect(searchSettings(SETTINGS_INDEX, "  ")).toEqual([]);
  });
});
