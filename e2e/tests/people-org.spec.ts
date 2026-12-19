/**
 * UI round 3, W6: people and organization pages. Scribes table and editor sections, quick add
 * with the duplicate warning, saved views, Organization, and axe on every page W6 changed.
 */
import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

test("scribes: editor in sections with a pinned Save, quick add warns about duplicates", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/scribes");
  await expect(page.getByRole("heading", { name: "Scribes", level: 1 })).toBeVisible();
  await expect(page.getByText("Find and edit scribes: contact details")).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("row", { name: "Edit Jamie Brooks" }).click();
  const editor = page.getByRole("region", { name: "Edit Jamie Brooks" });
  for (const s of ["Details", "Work", "Training", "Flags"]) await expect(editor.getByRole("tab", { name: s })).toBeVisible();
  await editor.getByRole("tab", { name: "Flags" }).click();
  await expect(editor.getByText("On probation")).toBeVisible();
  await expect(editor.getByRole("button", { name: "Save" })).toBeVisible();
  await expectAccessible(page);
  await editor.getByRole("button", { name: "Close editor" }).click();

  await page.getByRole("button", { name: "Add scribe" }).first().click();
  await page.getByRole("menuitem", { name: /Someone already working/ }).click();
  const dialog = page.getByRole("dialog", { name: "Add a scribe" });
  await dialog.getByLabel("Name").fill("Jamie Brooks");
  await expect(dialog.getByText("Jamie Brooks is already on file")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Add and invite" })).toBeDisabled();
  await dialog.getByLabel("Name").fill("Robin Ortiz");
  await dialog.getByLabel("Work email (sign-in)").fill("robin.ortiz@scribeamerica.com");
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Add scribe", exact: true }).click();
  await expect(page.getByRole("region", { name: "Edit Robin Ortiz" })).toBeVisible();
});

test("scribes: quick filters and a saved view", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/scribes");
  await page.getByRole("group", { name: "Quick filters" }).getByRole("button", { name: "Probation" }).click();
  await expect(page.getByRole("row", { name: "Edit Jamie Brooks" })).toBeVisible();
  await expect(page.getByRole("row", { name: "Edit Sam Rivera" })).toBeHidden();
  await page.getByRole("button", { name: "Save view" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("On probation");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("group", { name: "Saved views" }).getByRole("button", { name: "On probation" })).toHaveAttribute("aria-pressed", "true");
});

test("organization page links into each list", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/organization");
  await expect(page.getByRole("heading", { name: "Organization", level: 1 })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: /trained scribes?/ }).first().click();
  await expect(page).toHaveURL(/\/scribes\?site=/);
});

for (const path of ["/providers", "/people", "/people#leaving", "/training", "/attendance", "/sites", "/clients", "/change-requests"]) {
  test(`axe: ${path} @phone`, async ({ page }) => {
    await signIn(page, ADMIN);
    // Let sign-in land before leaving, so its redirect can't pull the page back to Today.
    await expect(page).toHaveURL(/localhost:\d+\/$/);
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.locator("h1")).toBeVisible();
    await expectAccessible(page);
  });
}
