import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Settings > Structure (docs/adr/0056). Screenshots for the PR go to SHOTS when set. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

test("builds your own org structure: a level, a group inside it, and where the wall sits @phone", async ({ page }, info) => {
  await signIn(page, ADMIN);
  const suffix = info.project.name;
  try {
    await page.goto("/settings?page=structure");
    await expect(page.getByRole("heading", { name: "Levels" })).toBeVisible();
    await expect(page.getByLabel("Wall workers apart by")).toHaveValue(/.+/);
    await expect(page.getByRole("tree", { name: "Your structure" }).getByRole("treeitem", { name: /North/ })).toBeVisible();

    await page.getByLabel("New level name").fill("Region");
    await page.getByRole("button", { name: "Add level" }).click();
    await expect(page.getByLabel("One", { exact: true }).nth(1)).toHaveValue("Region");

    await page.getByRole("button", { name: "Add group" }).click();
    const dialog = page.getByRole("dialog", { name: "Add group" });
    await dialog.getByLabel("Level").selectOption({ label: "Region" });
    await dialog.getByLabel("Name").fill(`East ${suffix}`);
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByRole("treeitem", { name: new RegExp(`East ${suffix}`) })).toBeVisible();

    // Move the North division inside East.
    await page.getByRole("treeitem", { name: /^North/ }).first().click();
    const north = page.getByRole("dialog", { name: "North" });
    await north.getByLabel("Inside").selectOption({ label: `East ${suffix}` });
    await north.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("treeitem", { name: new RegExp(`East ${suffix}`) })).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator('[role=treeitem][aria-level="2"]', { hasText: "North" }).first()).toBeVisible();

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
