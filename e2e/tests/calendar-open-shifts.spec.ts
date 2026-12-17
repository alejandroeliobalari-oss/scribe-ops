import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

test("the calendar shows open shifts beside it and points at one", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/calendar");
  const panel = page.getByRole("complementary", { name: "Open shifts" });
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: /All upcoming/ }).click();
  const show = panel.getByRole("button", { name: /show .* on the calendar/i }).first();
  await expect(show).toBeVisible();
  await expectAccessible(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/panel-${test.info().project.name}.png` });

  await show.click();
  // The calendar moves to that day and the shift is highlighted.
  await expect(page.locator("[data-shift-id].ring-warning")).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pointed-${test.info().project.name}.png` });

  // Hiding the panel is remembered.
  await panel.getByRole("button", { name: "Hide open shifts" }).click();
  await expect(panel).toBeHidden();
  await page.reload();
  await expect(page.getByRole("complementary", { name: "Open shifts" })).toBeHidden();
  await page.getByRole("button", { name: /^Open shifts/ }).click();
  await expect(page.getByRole("complementary", { name: "Open shifts" })).toBeVisible();
});
