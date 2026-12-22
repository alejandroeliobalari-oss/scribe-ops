import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Settings > Training steps (docs/adr/0057): a path's steps, a draft, the preview and publishing. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};
const tag = () => test.info().project.name;

test("add a path, add a step to its draft, preview and publish @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings?page=training");
  // ScribeAmerica's steps, as Roster ran them before.
  const editor = page.getByTestId("training-steps-editor");
  await expect(editor.getByRole("list", { name: "New scribe steps" }).getByRole("listitem")).toHaveCount(8);
  await expect(editor).toContainText("Trainer sign-off");
  await expectAccessible(page);
  await shot(page, "training-steps-default");

  // A retry shares the database, so it needs its own name.
  const name = `Float scribe ${tag()}${test.info().retry || ""}`;
  await page.getByLabel("New path name").fill(name);
  await page.getByRole("button", { name: "Add path" }).click();
  await expect(page.getByRole("button", { name: new RegExp(`${name} · draft`) })).toHaveAttribute("aria-pressed", "true");
  await expect(editor).toContainText("Draft, version 1");

  await editor.getByRole("button", { name: "Add step" }).click();
  const dialog = page.getByRole("dialog", { name: "Add step" });
  await dialog.getByLabel("Step").fill("HIPAA course");
  await dialog.getByLabel("Kind").selectOption({ label: "Form link" });
  await dialog.getByLabel("Form link").fill("http://learn.example.com/hipaa");
  await dialog.getByRole("button", { name: "Add step" }).click();
  await expect(dialog.getByText("Add the form's https:// link.")).toBeVisible();
  await dialog.getByLabel("Form link").fill("https://learn.example.com/hipaa");
  await dialog.getByLabel("Due").fill("3");
  await expectAccessible(page);
  await shot(page, "training-steps-step-dialog");
  await dialog.getByRole("button", { name: "Add step" }).click();
  await expect(dialog).toBeHidden();

  const steps = editor.getByRole("list", { name: `${name} steps` });
  await expect(steps.getByRole("listitem").last()).toContainText("HIPAA course");
  await steps.getByRole("button", { name: "Move HIPAA course up" }).click();
  await expect(steps.getByRole("listitem").nth(-2)).toContainText("HIPAA course");

  const before = editor.getByRole("region", { name: "Before you publish" });
  await expect(before).toContainText("Added: HIPAA course");
  await expect(before).toContainText("New starts get version 1.");
  // Check from the top: scrolled, the sticky phone header can cover part of a step's buttons.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectAccessible(page);
  await shot(page, "training-steps-draft");
  await before.getByRole("button", { name: "Publish version 1" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Publish" }).click();
  await expect(editor).toContainText("Version 1, published");
  await expect(editor.getByRole("button", { name: "Edit steps" })).toBeVisible();
});
