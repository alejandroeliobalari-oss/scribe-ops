import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Settings > Shift rules (readiness WS5, docs/adr/0064): defaults, a draft rule, the preview, publishing and going back. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test.describe.configure({ mode: "serial" });

test("ScribeAmerica starts on today's rule, and a new hard block is previewed before publishing @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings?page=shift-rules");
  const editor = page.getByTestId("shift-rules-editor");
  await expect(editor).toContainText("Roster's defaults");
  // Today's behaviour: provider language and gender keep people from picking up; managers are warned.
  await expect(editor.getByRole("list", { name: "Pickups only" })).toContainText("Provider's language and gender preference, every shift");
  await expect(editor).toContainText("No hard blocks");
  await expectAccessible(page);
  await shot(page, "shift-rules-default");

  await editor.getByRole("button", { name: "Edit rules" }).click();
  await expect(editor).toContainText("Draft, version 1");
  await editor.getByRole("button", { name: "Add rule" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add rule" });
  await dialog.getByLabel("They need").selectOption({ label: "Current credential" });
  await dialog.getByLabel("Credential").selectOption({ label: "TB test" });
  await expect(dialog.getByRole("radio", { name: /Hard block/ })).toBeChecked();
  await expectAccessible(page);
  await shot(page, "shift-rules-add");
  await dialog.getByRole("button", { name: "Add rule" }).click();
  await expect(dialog).toBeHidden();
  await expect(editor.getByRole("list", { name: "Hard blocks" })).toContainText("Current TB test, every shift");

  const preview = page.getByTestId("shift-rules-preview");
  await expect(preview).toContainText("Added: Current TB test, every shift");
  await expect(preview).toContainText("Already given, now blocked");
  await expect(preview).toContainText(/don't meet it today/);
  await expectAccessible(page);
  await preview.scrollIntoViewIfNeeded();
  await shot(page, "shift-rules-preview");

  // Leave the seeded org as it was for the other specs.
  await editor.getByRole("button", { name: "Discard draft" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard draft" }).click();
  await expect(editor).toContainText("Roster's defaults");
});
