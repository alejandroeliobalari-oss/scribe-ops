/**
 * Ideas round three, WS2 everyday ease of use (docs/adr/0043): peek cards, recent and pinned
 * records, search in Settings from the command bar, choosing a start page, keeping a half-filled
 * New shift, Report a problem, and asking the help drawer.
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

async function shot(page: Page, name: string) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png` });
}

async function openAccount(page: Page) {
  await page.getByRole("button", { name: /your account and sign out/ }).first().click();
  const menu = page.getByRole("dialog", { name: /Demo/ });
  await expect(menu.getByRole("button", { name: "Sign out" })).toBeVisible();
  return menu;
}

test("peek, recent and pinned, settings search and start page", async ({ page, context }) => {
  await signIn(page, ADMIN);

  // EVE2: rest on a name for its card.
  await page.goto("/scribes");
  await page.getByRole("button", { name: "About Sam Rivera" }).waitFor({ state: "attached" });
  await page.getByText("Sam Rivera", { exact: true }).first().hover();
  const card = page.getByRole("dialog", { name: "Sam Rivera" });
  await expect(card.getByRole("link", { name: "555-0100" })).toBeVisible();
  await expect(card.getByRole("link", { name: "Open profile" })).toBeVisible();
  await expect(card).toContainText("North division");
  await page.waitForTimeout(300);
  await expectAccessible(page);
  await shot(page, "peek-card");

  // EVE4: the profile goes to Recent; pin it to the menu.
  await card.getByRole("link", { name: "Open profile" }).click();
  await expect(page).toHaveURL(/\/scribes\/scr_1$/);
  await page.getByRole("button", { name: "Pin to menu" }).click();
  await expect(page.getByRole("group", { name: "Pinned" }).getByRole("link", { name: /Sam Rivera/ })).toBeVisible();
  await page.goto("/providers");
  const menu = await openAccount(page);
  await expect(menu.getByRole("region", { name: "Recent" }).or(menu.locator("section", { hasText: "Recent" })).getByRole("link", { name: /Sam Rivera/ })).toBeVisible();
  await page.waitForTimeout(300);
  await expectAccessible(page);
  await shot(page, "account-recent");
  await page.keyboard.press("Escape");

  // EVE6: settings from the command bar, jumping to the setting.
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: /Search Roster/ }).fill("idle sign");
  await shot(page, "settings-search");
  await page.getByRole("listbox", { name: "Results" }).getByRole("option", { name: /Idle sign-out/ }).first().click();
  await expect(page).toHaveURL(/\/settings\?page=security/);
  await expect(page.getByRole("heading", { level: 2, name: "Security" })).toBeVisible();

  // EVE10: any page can be the start page, on every device.
  const acct = await openAccount(page);
  await acct.getByLabel("Start on").selectOption({ label: "Tasks" });
  await expect(page.getByText("Roster now opens on Tasks.")).toBeVisible();
  await page.keyboard.press("Escape");
  const other = await context.newPage();
  try {
    await other.goto("/");
    await expect(other).toHaveURL(/\/tasks$/);
  } finally {
    await other.close();
    const back = await openAccount(page);
    await back.getByLabel("Start on").selectOption({ label: "Calendar" });
    await expect(page.getByText("Roster now opens on Calendar.")).toBeVisible();
    await page.keyboard.press("Escape");
  }
  // Unpin so later flows start with a clean menu.
  await page.goto("/scribes/scr_1");
  await page.getByRole("button", { name: "Unpin" }).click();
});

test("half-filled New shift, Report a problem and Ask the help", async ({ page }) => {
  await signIn(page, ADMIN);

  // EVE7: fill part of a New shift, leave, and get it back.
  await page.goto("/?new=1");
  const dialog = page.getByRole("dialog", { name: "New shift" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Provider", { exact: true }).selectOption({ label: "Dr. Riley Okafor" });
  await page.waitForTimeout(800);
  await page.goto("/coverage");
  await page.goto("/?new=1");
  await expect(dialog.getByText("You have an unfinished new shift from earlier.")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "new-shift-draft");
  await dialog.getByRole("button", { name: "Restore draft" }).click();
  await expect(dialog.getByLabel("Provider", { exact: true })).toHaveValue("prv_4");
  await page.goto("/coverage");

  // ONB7: ask the help drawer.
  await page.getByRole("button", { name: "How this works" }).click();
  const help = page.getByRole("dialog", { name: /How Coverage works/ });
  await help.getByLabel("Your question about Roster").fill("How do I change the dates coverage shows?");
  await help.getByRole("button", { name: "Ask" }).click();
  await expect(help.getByRole("status")).toBeVisible({ timeout: 15_000 });
  await expectAccessible(page);
  await shot(page, "help-ask");
  await help.getByLabel("Your question about Roster").fill("Qwertyuiop zxcvbnm asdfgh?");
  await help.getByRole("button", { name: "Ask" }).click();
  await expect(help.getByRole("status")).toContainText("I don't know");
  await page.keyboard.press("Escape");

  // EVE5: report a problem; without GitHub set up it becomes a task.
  const menu = await openAccount(page);
  await menu.getByRole("button", { name: "Report a problem or idea" }).click();
  const report = page.getByRole("dialog", { name: "Report a problem or idea" });
  await report.getByLabel("What happened?").fill("The coverage dates are hard to find on my phone.");
  await page.waitForTimeout(300);
  await expectAccessible(page);
  await shot(page, "report-problem");
  await report.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("saved as a task", { exact: false })).toBeVisible();
  await page.goto("/tasks");
  await expect(page.getByText("Problem: The coverage dates are hard to find on my phone.").first()).toBeVisible();
});

test("peek and recent on a phone @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/sites");
  await page.getByRole("button", { name: "About North Clinic" }).click();
  const card = page.getByRole("dialog", { name: "North Clinic" });
  await expect(card.getByRole("link", { name: "Open site" })).toBeVisible();
  await page.waitForTimeout(300);
  await expectAccessible(page);
  await shot(page, "peek-card");
  await page.keyboard.press("Escape");
  const menu = await openAccount(page);
  await expect(menu.getByLabel("Start on")).toBeVisible();
  await page.waitForTimeout(300);
  await expectAccessible(page);
  await shot(page, "account-menu");
});
