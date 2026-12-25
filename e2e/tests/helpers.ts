import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Seed accounts (apps/api/scripts/seed.ts). */
export const ADMIN = "admin@scribeamerica.com";
export const CHIEF = "chief@scribeamerica.com";
export const SCRIBE = "sam.rivera@scribeamerica.com";

/** Same key as KEY in apps/web/src/portal/tour.tsx. */
const PORTAL_TOUR_KEY = "roster.portal-tour.v1";

/**
 * Signs in through the local dev login on the sign-in page. The scribe portal's first-visit tour is
 * marked as seen first: waiting to see whether it opens cost 3 seconds on every manager sign-in.
 * Specs that sign in another way still meet the tour and skip it with closeTour().
 */
export async function signIn(page: Page, email: string) {
  await page.addInitScript((key) => {
    try {
      localStorage.setItem(key, "2026-01-01T00:00:00.000Z");
    } catch {
      // No storage on this page (about:blank): nothing to mark.
    }
  }, PORTAL_TOUR_KEY);
  await page.goto("/login");
  await page.getByLabel("Dev login (local only)").fill(email);
  await page.getByLabel("Dev login (local only)").press("Enter");
  await expect(page.getByLabel("Dev login (local only)")).toBeHidden();
  await closeWhatsNew(page);
}

/** Skips the scribe portal's first-visit tour (POR12) if it opens. */
export async function closeTour(page: Page) {
  const skip = page.getByRole("dialog").getByRole("button", { name: "Skip" });
  try {
    await skip.waitFor({ state: "visible", timeout: 3000 });
  } catch {
    return;
  }
  await skip.click();
  await expect(skip).toBeHidden();
}

/** The What's new banner was removed (2026-12-20); kept as a no-op so older specs still read the same. */
export async function closeWhatsNew(_page: Page) {
  return;
}

/** Fails on serious or critical WCAG 2.2 AA problems on the current page (PLA4). */
export async function expectAccessible(page: Page) {
  // Let fade-ins (toasts, menus) finish first: half-faded text reads as low contrast.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const bad = result.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.help} (${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")})`);
  expect(bad, `accessibility problems on ${page.url()}`).toEqual([]);
}

/** A date `days` from today as YYYY-MM-DD. */
export function inDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Opens a page section tab. Past 6 sections the later ones sit under "More" (design critique R5),
 * so this opens that menu when the tab isn't in the row.
 */
export async function openPageTab(page: Page, name: string) {
  const tab = page.getByRole("tab", { name, exact: true });
  if (await tab.isVisible()) return tab.click();
  await page.getByRole("button", { name: /^More sections/ }).click();
  await page.getByRole("menuitem", { name }).click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
}
