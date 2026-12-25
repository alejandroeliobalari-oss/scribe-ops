import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

/** Round-three onboarding (docs/adr/0042): new hire in one step, invites, details check, new chief, and the portal cards. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};
const tag = () => test.info().project.name;

test("add a new hire in one step and see each step's outcome @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/scribes");
  await page.getByRole("button", { name: "Add scribe" }).click();
  await page.getByRole("menuitem", { name: /New hire/ }).click();
  const dialog = page.getByRole("dialog", { name: "Add a new hire" });
  await dialog.getByLabel("Name").fill(`Dana Reyes ${tag()}`);
  await dialog.getByLabel("Work email (sign-in)").fill(`dana.${tag()}@scribeamerica.com`);
  await dialog.getByLabel("Personal email").fill(`dana.${tag()}@example.com`);
  await dialog.getByLabel("Home Division").selectOption({ label: "North" });
  await dialog.getByRole("group", { name: "Where" }).getByRole("checkbox").first().check();
  await expectAccessible(page);
  await shot(page, "new-hire-form");
  await dialog.getByRole("button", { name: "Add new hire" }).click();

  const result = page.getByRole("dialog", { name: /Dana Reyes .* is (added|all set)/ });
  await expect(result).toBeVisible();
  const steps = result.getByRole("list", { name: /Steps for Dana Reyes/ });
  await expect(steps.locator('[data-step="scribe"][data-status="done"]')).toBeVisible();
  await expect(steps.locator('[data-step="divisions"][data-status="done"]')).toBeVisible();
  await expect(steps.locator('[data-step="checklist"][data-status="done"]')).toBeVisible();
  // No trainer picked: training shifts wait for later.
  await expect(steps.locator('[data-step="training_shifts"][data-status="skipped"]')).toBeVisible();
  // Gmail isn't connected locally: the emails are ready in Gmail, with Try again.
  const invite = steps.locator('[data-step="invite"]');
  await expect(invite.getByRole("link", { name: "Open in Gmail" })).toBeVisible();
  await expect(invite.getByRole("button", { name: "Try again" })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "new-hire-result");
  await result.getByRole("link", { name: "Open profile" }).click();
  await expect(page.getByTestId("onboarding-section")).toContainText("0 of 8 done");
  await shot(page, "new-hire-profile");
});

test("invite scribes to the portal and see who confirmed their details @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/people#invites");
  await expect(page.getByText("Jamie Brooks").first()).toBeVisible();
  const invite = page.getByRole("button", { name: /^Invite \d+ scribes?$/ });
  // Everyone may be invited already: a retry and the phone run share the database.
  await expect(invite.or(page.getByRole("button", { name: /^Resend \d+ invites?$/ })).first()).toBeVisible();
  if (await invite.isVisible()) {
    await invite.click();
    await expect(page.getByText(/Gmail isn't connected, so open each one below/)).toBeVisible();
  }
  await expectAccessible(page);
  await shot(page, "people-invites");
  await page.goto("/people#details");
  await expect(page.getByRole("tab", { name: "Details check", selected: true })).toBeVisible();
  await expect(page.getByRole("tabpanel", { name: "Details check" }).getByLabel("Division")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "people-details");
});

test("make a Chief Scribe with starter views, Task rules and a welcome", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings?page=team");
  await page.getByRole("button", { name: "Make Chief Scribe" }).click();
  const dialog = page.getByRole("dialog", { name: "Make Chief Scribe" });
  await dialog.getByLabel("Was a scribe here").selectOption({ label: "Taylor Kim" });
  await expect(dialog.getByLabel("Name")).toHaveValue("Taylor Kim");
  await dialog.getByLabel("Manager sign-in email").fill("taylor.chief@scribeamerica.com");
  // Taylor's Home Division only: other divisions' scribes keep going to their own chiefs.
  await expect(dialog.getByRole("checkbox", { name: "North" })).toBeChecked();
  await expect(dialog.getByRole("checkbox", { name: "South" })).not.toBeChecked();
  await expectAccessible(page);
  await shot(page, "new-chief-form");
  await dialog.getByRole("button", { name: "Make Chief Scribe" }).click();
  const result = page.getByRole("dialog", { name: "Taylor Kim is a Chief Scribe" });
  await expect(result.locator('[data-step="scribe_link"][data-status="done"]')).toBeVisible();
  await expect(result.locator('[data-step="saved_views"][data-status="done"]')).toBeVisible();
  await expect(result.locator('[data-step="task_rules"][data-status="done"]')).toBeVisible();
  await expectAccessible(page);
  await shot(page, "new-chief-result");
});

test("a new scribe works through the first-week checklist, then confirms their details @phone", async ({ page, browser }) => {
  // A manager starts Sam's checklist (as the new hire flow would).
  const ctx = await browser.newContext();
  const admin = await ctx.newPage();
  await signIn(admin, ADMIN);
  expect(await admin.evaluate(async () => (await fetch("/api/onboarding/scribes/scr_1/first-week", { method: "POST" })).status)).toBe(201);
  await ctx.close();

  await signIn(page, SCRIBE);
  await page.goto("/");
  const card = page.getByTestId("first-week");
  await expect(card).toBeVisible();
  // Sam has a phone on file: Roster ticked that one.
  await expect(card.getByRole("checkbox", { name: "Add your phone number" })).toBeChecked();
  await card.getByRole("checkbox", { name: "Read the handbook" }).click();
  await expect(card.getByRole("checkbox", { name: "Read the handbook" })).toBeChecked();
  await expect(card.getByText("2 of 6 done")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "portal-first-week");
  for (const name of ["Put Roster on your phone", "Turn on notifications", "See your training shifts", "Meet your chief"]) {
    await card.getByRole("checkbox", { name }).click();
    if (name !== "Meet your chief") await expect(card.getByRole("checkbox", { name })).toBeChecked();
  }
  await expect(card).toBeHidden();

  const details = page.getByTestId("confirm-details");
  // The desktop run confirms first; the phone run then sees nothing due.
  if (tag() === "desktop") {
    await expect(details).toBeVisible();
    await details.getByRole("button", { name: "Add what's missing" }).click();
    await details.getByLabel("Emergency contact name").fill("Rosa Rivera");
    await details.getByLabel("Emergency contact phone").fill("555-0199");
    await expectAccessible(page);
    await shot(page, "portal-confirm-details");
    await details.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Thanks, your details are up to date.")).toBeVisible();
  }
  await expect(details).toBeHidden();
});
