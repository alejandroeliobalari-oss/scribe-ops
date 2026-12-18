import { expect, test } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

test("the sign-in page is accessible @phone", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("link", { name: /google/i })).toBeVisible();
  await expectAccessible(page);
});

test("a manager signs in to the admin app and signs out", async ({ page }) => {
  await signIn(page, ADMIN);
  await expect(page.getByRole("link", { name: "Open Shifts" }).first()).toBeVisible();
  // Sign out lives in the account menu (SHL11).
  await page.getByRole("button", { name: /your account and sign out/ }).first().click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByLabel("Dev login (local only)")).toBeVisible();
});

test("a scribe signs in to the portal, not the admin app @phone", async ({ page }) => {
  await signIn(page, SCRIBE);
  await expect(page.getByRole("link", { name: "Pick up", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/$/);
});
