import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

test("Settings has no Features page, keeps its own switches, and pages are accessible", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings");
  await expect(page.getByText("Your devices", { exact: true })).toBeVisible();
  await expect(page.getByText("Feature Flags", { exact: true })).toHaveCount(0);
  await expectAccessible(page);
  // The switches that remain start off.
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Security" }).click();
  await expect(page.getByLabel("Sign people out when idle")).not.toBeChecked();
  await expect(page.getByLabel("Nightly copies to Cloudflare R2")).not.toBeChecked();
  await expectAccessible(page);
  await page.goto("/settings?page=reports");
  await expect(page.getByLabel("Monthly provider pulse on the 1st")).not.toBeChecked();
  await expectAccessible(page);
  for (const path of ["/", "/time-off", "/tasks", "/scribes", "/providers", "/sites", "/activity"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expectAccessible(page);
  }
});
