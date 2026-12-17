import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Coverage looks two weeks ahead by default; the manager can pick another range, kept in the URL. */
test("Coverage defaults to the next 2 weeks and lets the manager pick how far ahead to look", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/coverage");
  const range = page.getByLabel("Show coverage for");
  await expect(range).toHaveValue("14");
  await expect(page.getByText(/unfilled in the next 2 weeks/)).toBeVisible();
  await page.waitForLoadState("networkidle");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/coverage-default.png`, fullPage: true });

  await range.selectOption("56");
  await expect(page).toHaveURL(/days=56/);
  await expect(page.getByText(/unfilled in the next 8 weeks/)).toBeVisible();

  await range.selectOption("custom");
  const until = page.getByLabel("Until");
  await expect(until).toBeVisible();
  const date = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 10);
    return d.toLocaleDateString("en-CA");
  });
  await until.fill(date);
  await expect(page).toHaveURL(/days=10/);
  await expect(page.getByText(/unfilled in the next 10 days/)).toBeVisible();
  await page.waitForLoadState("networkidle");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/coverage-custom.png`, fullPage: true });
  await expectAccessible(page);

  // A link keeps the range; the default leaves the URL clean.
  await page.reload();
  await expect(page.getByLabel("Show coverage for")).toHaveValue("custom");
  await page.getByLabel("Show coverage for").selectOption("14");
  await expect(page).not.toHaveURL(/days=/);
});
