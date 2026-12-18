import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, closeTour, closeWhatsNew, expectAccessible, signIn } from "./helpers";

/**
 * Design round 3 foundations (W1, docs/design/foundations.md): type is set in rem, so it follows the
 * browser's and the phone's text size (ACC1). These runs double the text size, the way a person with
 * "Font size: Very large" would see Roster, and check the main pages still read and fit.
 */
async function doubleTextSize(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.fontSize = "200%";
    });
  });
  await page.reload();
  await closeTour(page);
  await closeWhatsNew(page);
}

async function expectScaled(page: Page) {
  const h1 = page.getByRole("heading", { level: 1 }).first();
  await expect(h1).toBeVisible();
  // Page titles are 24px (1.5rem) at the default size, 22px on phones: doubled, they're at least 44px.
  const size = await h1.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(size).toBeGreaterThanOrEqual(44);
  // Body text follows too.
  const body = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
  expect(body).toBeGreaterThanOrEqual(28);
  // The page itself never scrolls sideways; wide tables scroll inside their own box.
  const [overflow, culprit] = await page.evaluate(() => {
    const W = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > W + 1 && !e.closest("nav"));
    const leaf = wide.find((e) => ![...e.children].some((c) => c.getBoundingClientRect().right > W + 1));
    return [document.documentElement.scrollWidth - W, leaf ? `${leaf.tagName} "${(leaf.textContent ?? "").trim().slice(0, 40)}"` : ""];
  });
  expect(overflow, `${page.url()} scrolls sideways at 200% text (${culprit})`).toBeLessThanOrEqual(1);
}

test("admin Today and Calendar follow a 200% text size", async ({ page }) => {
  await signIn(page, ADMIN);
  await doubleTextSize(page);
  await page.goto("/today");
  await expectScaled(page);
  await expectAccessible(page);
  await page.goto("/");
  await expectScaled(page);
  await expectAccessible(page);
});

test("the scribe portal follows a 200% text size @phone", async ({ page }) => {
  await signIn(page, SCRIBE);
  await doubleTextSize(page);
  await expectScaled(page);
  await expectAccessible(page);
});

test("touch screens get 44px controls and 16px field text @phone", async ({ page, isMobile }) => {
  test.skip(!isMobile, "touch only");
  await signIn(page, SCRIBE);
  await page.goto("/time-off");
  const field = page.locator('[data-slot="input"], [data-slot="native-select"]').first();
  await expect(field).toBeVisible();
  const box = await field.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(await field.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
});

test("row spacing is a per-person setting kept on this device", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings");
  await page.getByRole("radio", { name: /Comfortable/ }).check();
  await expect(page.locator("html")).toHaveAttribute("data-density", "comfortable");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-density", "comfortable");
  await page.getByRole("radio", { name: /Compact/ }).check();
  await expect(page.locator("html")).toHaveAttribute("data-density", "compact");
});
