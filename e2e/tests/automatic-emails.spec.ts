import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Automatic emails page: one row per shift situation, switches that save, timing, provider team emails. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test("email rules: starters listed, a new rule built, tested and saved @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/templates");
  await expect(page.getByRole("heading", { name: "Automatic emails", level: 1 })).toBeVisible();
  const rules = page.getByTestId("email-rule");
  await expect(rules).toHaveCount(8);
  await expect(rules.filter({ hasText: "Tell the provider a shift is open" })).toContainText("When a shift is left without a scribe");
  await expect(rules.filter({ hasText: "Still looking" })).toContainText("Off");
  await expectAccessible(page);
  await shot(page, "automatic-emails");

  // Build a rule: call-outs at any site tell the Chief Scribes and a typed address, 2 hours later.
  await page.getByRole("button", { name: "New rule" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Call-outs to the chiefs");
  await dialog.getByLabel("This happens").selectOption("shift_opened");
  await dialog.getByRole("group", { name: "Why it's open" }).getByLabel("Call-out").check();
  await dialog.getByLabel("Email", { exact: true }).selectOption({ label: "Provider notice: shift unfilled" });
  await dialog.getByRole("group", { name: "To" }).getByLabel("The provider", { exact: true }).uncheck();
  await dialog.getByRole("group", { name: "To" }).getByLabel("The provider's Chief Scribes").check();
  await dialog.getByLabel("Also send to").fill("regional@example.com");
  await dialog.getByLabel("Timing").selectOption("2");
  await expect(dialog.getByText(/When a shift is left without a scribe, if the reason is call-out: send “Provider notice: shift unfilled” to the provider's Chief Scribes, regional@example.com, 2 hours later/)).toBeVisible();
  await dialog.getByRole("button", { name: "Test rule" }).click();
  await expect(dialog.getByRole("status")).toContainText(/It would send|It wouldn't send/);
  await expectAccessible(page);
  await shot(page, "email-rule-editor");
  await dialog.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByText("Call-outs to the chiefs saved.")).toBeVisible();
  await expect(rules).toHaveCount(9);

  // Turn a starter on, then delete the new rule.
  await rules.filter({ hasText: "Still looking" }).getByRole("switch").click();
  await expect(page.getByText("Still looking on.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("email-rule").filter({ hasText: "Still looking" }).getByRole("switch")).toBeChecked();
  await shot(page, "automatic-emails-after");
  await page.getByTestId("email-rule").filter({ hasText: "Still looking" }).getByRole("switch").click();
  await page.getByRole("button", { name: "More actions for Call-outs to the chiefs" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete rule" }).click();
  await expect(page.getByTestId("email-rule")).toHaveCount(8);

  // Edit the email's wording jumps to the template.
  await page.getByRole("button", { name: "More actions for Coverage found" }).click();
  await page.getByRole("menuitem", { name: "Edit the email's wording" }).click();
  await expect(page).toHaveURL(/#templates$/);
  await expect(page.getByLabel("Name")).toHaveValue("Provider notice: coverage found");
  await expect(page.getByRole("button", { name: "Why the shift is open" })).toBeVisible();
});

test("a provider's team emails are checked and kept", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/providers");
  await page.getByText("Dr. Avery Lin").first().click();
  const team = page.getByLabel("Team emails");
  await team.fill("office@clinic.test, not-an-email");
  await expect(page.getByText("Check not-an-email: that isn't an email address.")).toBeVisible();
  await team.fill("office@clinic.test, MA@clinic.test");
  await page.getByRole("button", { name: /^Save/ }).first().click();
  await expect(page.getByText("Dr. Avery Lin saved.")).toBeVisible();
  await page.reload();
  await page.getByText("Dr. Avery Lin").first().click();
  await expect(page.getByLabel("Team emails")).toHaveValue("office@clinic.test, ma@clinic.test");
  await shot(page, "provider-team-emails");
});
