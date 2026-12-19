import { expect, test, type Locator, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Settings > Structure (docs/adr/0056). Screenshots for the PR go to SHOTS when set. */
const shot = async (page: Page, name: string, fullPage = true) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage });
};

/** The kit Combobox is a native select up to 8 options and a search picker past that. */
const pick = async (field: Locator, label: string) => {
  if ((await field.evaluate((el) => el.tagName)) === "SELECT") {
    const value = await field.locator("option", { hasText: label }).first().getAttribute("value");
    return field.selectOption(value ?? "");
  }
  await field.fill(label);
  await field.page().getByRole("option", { name: label }).first().click();
};

test("builds your own org structure: a level, a group inside it, and where the wall sits @phone", async ({ page }, info) => {
  await signIn(page, ADMIN);
  const suffix = info.project.name;
  try {
    await page.goto("/settings?page=structure");
    await expect(page.getByRole("heading", { name: "Your structure" })).toBeVisible();
    await expect(page.getByText(/Walled by client\./)).toBeVisible();
    await expect(page.getByRole("tree", { name: "Your structure" }).getByRole("treeitem", { name: /North/ })).toBeVisible();

    // Add a Region level above Divisions.
    await page.getByRole("button", { name: "Edit levels" }).click();
    const levels = page.getByRole("dialog", { name: "Edit levels" });
    await levels.getByLabel("New level name").fill("Region");
    await levels.getByRole("button", { name: "Add level" }).click();
    await expect(levels.getByLabel("One", { exact: true }).nth(1)).toHaveValue("Region");
    await levels.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("list", { name: "Levels" })).toContainText("Regions");

    // Add a region; it opens in the details panel.
    await page.getByRole("button", { name: "Add group" }).click();
    const dialog = page.getByRole("dialog", { name: "Add group" });
    await dialog.getByLabel("Level").selectOption({ label: "Region" });
    await dialog.getByLabel("Name").fill(`East ${suffix}`);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("treeitem", { name: new RegExp(`East ${suffix}`) })).toBeVisible();
    const phone = info.project.name === "phone";
    if (phone) await page.getByRole("dialog", { name: `East ${suffix}` }).getByRole("button", { name: "Close" }).first().click();
    else await expect(page.getByRole("region", { name: `East ${suffix}` })).toBeVisible();

    // Move the North division inside East from its panel.
    await page.getByRole("treeitem", { name: /^North/ }).first().click();
    await pick(page.getByLabel("Inside", { exact: true }).last(), `East ${suffix}`);
    await expect(page.getByRole("treeitem", { name: new RegExp(`East ${suffix}`) })).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator('[role=treeitem][aria-level="2"]', { hasText: "North" }).first()).toBeVisible();
    await shot(page, `structure-${suffix}-group`, !phone);
    if (phone) await page.getByRole("dialog", { name: "North" }).getByRole("button", { name: "Close" }).first().click();

    await expectAccessible(page);
    await shot(page, `structure-${suffix}`);
  } finally {
    // Leave the default shape behind for later specs.
    await page.evaluate(async () => {
      const p = (await (await fetch("/api/structure")).json()) as { levels: { id: string; anchor: string | null }[] };
      for (const l of p.levels.filter((x) => !x.anchor)) await fetch(`/api/structure/levels/${l.id}`, { method: "DELETE" });
    });
  }
});
