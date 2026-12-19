/**
 * Notifications and follow-up (ideas round three WS3, docs/adr/0044): My notifications with a
 * switch per kind and quiet hours, snoozing a task, "changed since you last looked", and the
 * Feature usage report. Set SHOTS=<dir> to save screenshots for the PR.
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CHIEF, SCRIBE, expectAccessible, signIn } from "./helpers";

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
}

test("managers choose phone, email and text per kind, with quiet hours; urgent ones stay on @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings?page=you");
  const card = page.locator("#notifications");
  await expect(card.getByRole("heading", { name: "What reaches you where" })).toBeVisible();
  // Call-outs can't be switched off on the phone.
  await expect(card.getByRole("checkbox", { name: "Call-outs: Phone" })).toBeDisabled();
  await expect(card.getByRole("checkbox", { name: "Call-outs: Phone" })).toBeChecked();
  await card.getByRole("checkbox", { name: "Shift comments: Phone" }).uncheck();
  // Both projects share one database: the desktop run may have turned them on already.
  const quiet = card.getByRole("switch", { name: "Quiet hours" });
  if ((await quiet.getAttribute("aria-checked")) !== "true") await quiet.click();
  await expect(card.getByLabel("Quiet from")).toHaveValue("22:00");
  await expectAccessible(page);
  await shot(page, "my-notifications");
  await card.getByRole("button", { name: "Save notifications" }).click();
  await expect(page.getByText("Notification settings saved.")).toBeVisible();
  await page.reload();
  await expect(page.locator("#notifications").getByRole("checkbox", { name: "Shift comments: Phone" })).not.toBeChecked();
  await expect(page.locator("#notifications").getByLabel("Until")).toHaveValue("07:00");
});

test("scribes have the same page in the portal @phone", async ({ page }) => {
  await signIn(page, SCRIBE);
  await page.goto("/notifications");
  await expect(page.getByRole("heading", { name: "My notifications", level: 1 })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "New open shifts: Phone" })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Site closed today: Phone" })).toBeDisabled();
  await expectAccessible(page);
  await shot(page, "portal-notifications");
});

test("a snoozed task leaves my list and comes back with Wake now @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/tasks");
  const title = `Check the badge list ${test.info().project.name}`;
  await page.getByPlaceholder(/Add a task/).fill(title);
  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText(title)).toBeVisible();
  await page.getByRole("button", { name: `Snooze: ${title}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await expectAccessible(page);
  await shot(page, "snooze-dialog");
  await dialog.getByRole("button", { name: /Tomorrow morning/ }).click();
  await expect(page.getByText(/^Snoozed until /).first()).toBeVisible();
  await expect(page.getByRole("tabpanel").getByText(title)).toHaveCount(0);
  await page.getByRole("tab", { name: /Snoozed/ }).click();
  await expect(page.getByText(title)).toBeVisible();
  await shot(page, "tasks-snoozed");
  await page.getByRole("button", { name: `Wake now: ${title}` }).click();
  await page.getByRole("tab", { name: /Open/ }).click();
  await expect(page.getByText(title)).toBeVisible();
});

test("Tasks marks what someone else changed since I last looked", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/tasks");
  await expect(page.getByRole("heading", { name: "Tasks", level: 1 })).toBeVisible();
  await page.waitForLoadState("networkidle");

  await page.context().clearCookies();
  await signIn(page, CHIEF);
  await page.goto("/tasks");
  const title = "Ask the North clinic about parking";
  await page.getByPlaceholder(/Add a task/).fill(title);
  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText(title)).toBeVisible();

  await page.context().clearCookies();
  await page.evaluate(() => sessionStorage.clear());
  await signIn(page, ADMIN);
  await page.goto("/tasks");
  const since = page.getByRole("region", { name: "Changes since you last looked" });
  await expect(since.getByText(/1 change since you last looked/)).toBeVisible();
  await since.getByRole("button", { name: /Show/ }).click();
  await expect(since.getByRole("link", { name: /Added a task|task/i }).first()).toBeVisible();
  await expect(page.getByText("Changed").first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "tasks-changed");
});

test("System health shows which pages each role opens", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/");
  await page.goto("/system#usage");
  await expect(page.getByRole("heading", { name: "Manager pages" })).toBeVisible();
  await expect(page.getByRole("row", { name: /Calendar/ }).first()).toBeVisible();
  await expect(page.getByText("Not opened in 30 days").first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "feature-usage");
});
