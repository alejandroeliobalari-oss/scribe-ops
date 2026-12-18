/**
 * Task age: open Tasks show how long they've been open, warn at 24 and 48 hours, and can be
 * listed oldest first. The browser clock is moved forward to age a Task made just now.
 * Set SHOTS=<dir> to save screenshots for the PR.
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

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
