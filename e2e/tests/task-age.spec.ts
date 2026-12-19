/**
 * Task age: open Tasks show how long they've been open, warn at 24 and 48 hours, and can be
 * listed oldest first. The browser clock is moved forward to age a Task made just now.
 * Set SHOTS=<dir> to save screenshots for the PR.
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CHIEF, expectAccessible, inDays, signIn } from "./helpers";

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${process.env.SHOTS}/${name}-${page.viewportSize()!.width}.png`, fullPage: true });
}

test("open Tasks show their age and warn at 24 and 48 hours @phone", async ({ page }) => {
  const start = Date.now();
  await page.clock.install({ time: start });
  await signIn(page, ADMIN);
  await page.goto("/tasks");
  const title = `Talk to Juliana about the schedule ${test.info().project.name}`;
  await page.getByPlaceholder(/Add a task/).fill(title);
  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText(/Open \d+ min/).first()).toBeVisible();
  await page.getByRole("button", { name: "Oldest first" }).click();
  await expect(page.getByRole("button", { name: "Oldest first" })).toHaveAttribute("aria-pressed", "true");
  await shot(page, "task-age-fresh");

  // A day and a bit later: amber, with a count above the list.
  await page.clock.setFixedTime(start + 26 * 3_600_000);
  await page.reload();
  await expect(page.getByText(/Open 1 day \d+ h · over 24 hours/).first()).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /open over (24|48) hours/ })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "task-age-24h");

  // Two days later: the 48-hour warning.
  await page.clock.setFixedTime(start + 49 * 3_600_000);
  await page.reload();
  await expect(page.getByText("Open 2 days · over 48 hours").first()).toBeVisible();
  await shot(page, "task-age-48h");

  // Done: the row says how long it took.
  await page.getByRole("button", { name: `Done: ${title}` }).click();
  await page.getByRole("tab", { name: "Done" }).click();
  await expect(page.getByText(/^Done in /).first()).toBeVisible();
});

test("a senior role gives a chief a task with a deadline, and it warns as it passes", async ({ page }) => {
  const start = Date.now();
  await page.clock.install({ time: start });
  await signIn(page, ADMIN);
  await page.goto("/tasks");
  const title = "Talk to the new scribe about badges";
  await page.getByPlaceholder(/Add a task/).fill(title);
  await page.getByLabel("Due", { exact: true }).fill(inDays(1));
  await page.getByLabel("by", { exact: true }).first().fill("15:00");
  await page.getByLabel("For", { exact: true }).selectOption({ label: "Demo Chief Scribe" });
  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText("Assigned to Demo Chief Scribe").first()).toBeVisible();
  await expect(page.getByText(/Due (tomorrow|\w+day) 3:00\sPM/).first()).toBeVisible();
  await page.getByLabel("Show").selectOption("assigned");
  await expect(page.getByText(title)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "task-assigned-senior");

  // The chief sees it as theirs; after the deadline it's overdue.
  await page.context().clearCookies();
  await page.clock.setFixedTime(start + 2 * 86_400_000);
  await signIn(page, CHIEF);
  await page.goto("/tasks");
  await expect(page.getByText("Assigned to you by Demo Senior Chief").first()).toBeVisible();
  await expect(page.getByText(/Overdue \d/).first()).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /past (its|their) deadline/ })).toBeVisible();
  await shot(page, "task-assigned-chief");

  // The chief moves the deadline, which needs a reason; only senior roles choose who it's for.
  await expect(page.getByRole("button", { name: `Snooze until tomorrow: ${title}` })).toHaveCount(0);
  await page.getByRole("button", { name: `Change deadline: ${title}` }).click();
  await expect(page.getByLabel("For", { exact: true })).toHaveCount(0);
  await page.getByLabel("Due", { exact: true }).last().fill(inDays(4));
  await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
  await page.getByLabel("Why are you moving the deadline?").fill("Waiting on the badge office to reopen");
  await expectAccessible(page);
  await shot(page, "task-deadline-reason");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText(/Due (\w+day|\w+ \d+) 3:00\sPM/).first()).toBeVisible();

  // Whoever assigned it sees why, on the task and in their notifications.
  await page.context().clearCookies();
  await signIn(page, ADMIN);
  await page.goto("/tasks");
  await expect(page.getByText("Demo Chief Scribe moved the deadline: “Waiting on the badge office to reopen”")).toBeVisible();
  await shot(page, "task-deadline-moved-senior");
});
