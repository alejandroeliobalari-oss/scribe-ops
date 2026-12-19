import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

test("a manager drafts a WhatsApp Announcement of open shifts", async ({ page }) => {
  await signIn(page, ADMIN);
  // EVE1: Open shifts sits under Coverage in the menu.
  await page.getByRole("navigation", { name: "Main" }).first().getByRole("link", { name: /^Coverage/ }).click();
  await page.getByRole("navigation", { name: "Coverage pages" }).getByRole("link", { name: "Open shifts" }).click();
  await page.getByRole("checkbox", { name: /include .* in announcement/i }).first().check();
  await page.getByRole("button", { name: /announce/i }).first().click();
  const text = page.getByLabel("Announcement text");
  await expect(text).toBeVisible();
  await expect(text).toHaveValue(/Okafor|Patel/);
  await expect(page.getByRole("button", { name: /open whatsapp/i })).toBeEnabled();
  await expectAccessible(page);
});
