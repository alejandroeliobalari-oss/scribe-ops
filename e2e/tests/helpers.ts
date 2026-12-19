import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Seed accounts (apps/api/scripts/seed.ts). */
export const ADMIN = "admin@scribeamerica.com";
export const CHIEF = "chief@scribeamerica.com";
export const SCRIBE = "sam.rivera@scribeamerica.com";

/** Signs in through the local dev login on the sign-in page. */
export async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Dev login (local only)").fill(email);
  await page.getByLabel("Dev login (local only)").press("Enter");
  await expect(page.getByLabel("Dev login (local only)")).toBeHidden();
  await closeTour(page);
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

/** Closes the What's new banner (PLA6, POR3) if it shows for this person, so screenshots start clean. */
export async function closeWhatsNew(page: Page) {
  const close = page.getByRole("button", { name: "Close what's new" });
  try {
    await close.waitFor({ state: "visible", timeout: 3000 });
  } catch {
    return;
  }
  await expectAccessible(page);
  await close.click();
  await expect(close).toBeHidden();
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
