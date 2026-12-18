import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Automatic emails page: one row per shift situation, switches that save, timing, provider team emails. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test("Automatic emails lists each shift situation and saves switches and timing @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/templates");
  await expect(page.getByRole("heading", { name: "Automatic emails", level: 1 })).toBeVisible();
  const open = page.getByTestId("auto-open");
  await expect(open).toContainText("A shift loses its scribe");
  await expect(open).toContainText("Provider notice: shift unfilled");
  await expect(open.getByLabel("When to send the open-shift email")).toHaveValue("right_away");
  await expect(page.getByTestId("auto-covered")).toContainText("Provider notice: coverage found");
  await expect(page.getByTestId("auto-released")).toContainText("No longer needed on a shift");
  await expectAccessible(page);
  await shot(page, "automatic-emails");

  // Turn on "still looking" and pick a day count; both save at once.
  const still = page.getByTestId("auto-still-open");
  await still.getByRole("switch").click();
  await expect(page.getByText("Automatic emails saved.").first()).toBeVisible();
  await still.getByLabel("Days before the shift for the still-looking email").fill("5");
  await still.getByLabel("Days before the shift for the still-looking email").press("Enter");
  await open.getByLabel("When to send the open-shift email").selectOption("days_before");
  await expect(open.getByLabel("Days before the shift")).toHaveValue("14");
  await expect(page.getByText("5 days before, if it's still open")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("auto-still-open").getByRole("switch")).toBeChecked();
  await expect(page.getByTestId("auto-still-open").getByLabel("Days before the shift for the still-looking email")).toHaveValue("5");
  await expect(page.getByTestId("auto-open").getByLabel("When to send the open-shift email")).toHaveValue("days_before");
  await shot(page, "automatic-emails-changed");

  // Edit wording jumps to that template, with the open reason as a detail.
  await page.getByTestId("auto-covered").getByRole("button", { name: "Edit wording" }).click();
  await expect(page).toHaveURL(/#templates$/);
  await expect(page.getByLabel("Name")).toHaveValue("Provider notice: coverage found");
  await expect(page.getByRole("button", { name: "Why the shift is open" })).toBeVisible();
  await shot(page, "automatic-emails-edit-wording");

  // Put the defaults back for later flows.
  await page.goto("/templates");
  await page.getByTestId("auto-still-open").getByRole("switch").click();
  await page.getByTestId("auto-open").getByLabel("When to send the open-shift email").selectOption("right_away");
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
