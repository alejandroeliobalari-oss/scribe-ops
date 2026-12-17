import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

test("Settings shows Feature Flags and Security, and pages are accessible", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings");
  await expect(page.getByText("Feature Flags", { exact: true })).toBeVisible();
  await expect(page.getByText("Your devices", { exact: true })).toBeVisible();
  await expectAccessible(page);
  for (const path of ["/", "/time-off", "/tasks", "/scribes", "/providers", "/sites", "/activity"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expectAccessible(page);
  }
});
