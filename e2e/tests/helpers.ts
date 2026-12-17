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
}

/** Fails on serious or critical WCAG 2.2 AA problems on the current page (PLA4). */
export async function expectAccessible(page: Page) {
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
