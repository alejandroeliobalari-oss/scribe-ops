import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Settings > Words (readiness WS6, docs/adr/0066): own words in the menu, and the Medical assistants starter kit. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test.describe.configure({ mode: "serial" });

test("ScribeAmerica starts on its own words, and a renamed word reaches the menu @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings?page=words");
  const kit = page.getByRole("radiogroup", { name: "Starter kit" });
  await expect(kit.getByRole("radio", { name: /Medical scribes/ })).toBeChecked();
  await expect(page.locator("#settings-starter-kit")).toContainText("In use");
  const one = page.getByLabel("The people you schedule, one");
  await expect(one).toHaveValue("scribe");
  await expectAccessible(page);
  await shot(page, "words-default");

  await one.fill("float scribe");
  await expect(page.getByLabel("The people you schedule, more than one")).toHaveValue("float scribes");
  await expect(page.locator("p", { hasText: "In the menu:" })).toContainText("Float scribes");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Words saved.")).toBeVisible();
  await page.goto("/scribes");
  await expect(page.getByRole("heading", { level: 1, name: "Float scribes" })).toBeVisible();

  // Back to the default for the other specs.
  await page.goto("/settings?page=words");
  await page.getByRole("button", { name: "Back to “scribe”" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Words saved.")).toBeVisible();
});

test("the Medical assistants kit previews every change, then renames and adds drafts", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings?page=words");
  await page.getByRole("radiogroup", { name: "Starter kit" }).getByText("Medical assistants", { exact: true }).click();
  await page.getByRole("button", { name: "Use Medical assistants" }).click();
  const dialog = page.getByRole("dialog", { name: "Use Medical assistants?" });
  await expect(dialog).toContainText("Medical assistant / Medical assistants");
  await expect(dialog).toContainText("Lead Medical Assistant");
  await expect(dialog).toContainText("BLS (CPR) card");
  await expect(dialog).toContainText("New medical assistant, 9 steps, as a draft");
  await expectAccessible(page);
  await shot(page, "words-kit-preview");
  await dialog.getByRole("button", { name: "Apply Medical assistants" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/Medical assistants applied/)).toBeVisible();
  await expect(page.locator("#settings-starter-kit")).toContainText("In use");
  await expect(page.getByLabel("The people you schedule, one")).toHaveValue("medical assistant");
  await shot(page, "words-after-kit");

  // The menu, page titles and the account's role label use the new words.
  await page.goto("/sites");
  await expect(page.getByRole("heading", { level: 1, name: "Clinics" })).toBeVisible();
  await page.goto("/scribes");
  await expect(page.getByRole("heading", { level: 1, name: "Medical assistants" })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "words-menu-ma");

  // Shift rules wait in a draft; nothing is blocked yet.
  await page.goto("/settings?page=shift-rules");
  const editor = page.getByTestId("shift-rules-editor");
  await expect(editor).toContainText("Draft");
  await expect(editor.getByRole("list", { name: "Hard blocks" })).toContainText("Current BLS (CPR) card");

  // Put the seeded org back for the other specs: words, levels and roles, and drop the rules draft.
  await editor.getByRole("button", { name: "Discard draft" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Discard draft" }).click();
  await page.goto("/settings?page=words");
  await page.getByRole("radiogroup", { name: "Starter kit" }).getByText("Medical scribes", { exact: true }).click();
  await page.getByRole("button", { name: "Use Medical scribes" }).click();
  await page.getByRole("dialog", { name: "Use Medical scribes?" }).getByRole("button", { name: "Apply Medical scribes" }).click();
  await expect(page.getByLabel("The people you schedule, one")).toHaveValue("scribe");
});
