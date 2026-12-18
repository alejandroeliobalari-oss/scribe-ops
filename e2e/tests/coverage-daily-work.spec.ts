/**
 * UI round 3 W5: Coverage, Open Shifts, Approvals, Time off, Time cards, Review and Tasks.
 * Set SHOTS=<dir> to save screenshots for the PR.
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CHIEF, expectAccessible, signIn } from "./helpers";

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${process.env.SHOTS}/${name}-${page.viewportSize()!.width}.png`, fullPage: true });
}

test("Coverage has its sections as tabs with counts, Planning included @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/coverage");
  const tabs = page.getByRole("tablist", { name: "Coverage sections" });
  for (const name of [/^Gaps/, /^Draft a week/, /^Pairings/, /^Planning/]) await expect(tabs.getByRole("tab", { name })).toBeVisible();
  // The counts sit in a sentence and as filters, not floating chips (CVG3, FIL10).
  await expect(page.getByText(/need(s)? a scribe in the next 2 weeks/)).toBeVisible();
  await expect(page.getByRole("group", { name: "Show" }).getByRole("button", { name: /^All/ })).toBeVisible();
  // Every row's dropdowns are labelled and the best match says why (FIL3).
  await expect(page.getByText(/^Why \w+:/).first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "coverage-gaps");

  // Planning moved here from the Calendar (CLV2) and keeps its own address.
  await tabs.getByRole("tab", { name: /^Planning/ }).click();
  await expect(page).toHaveURL(/#planning$/);
  await page.reload();
  await expect(tabs.getByRole("tab", { name: /^Planning/ })).toHaveAttribute("aria-selected", "true");
  await expectAccessible(page);
  await shot(page, "coverage-planning");

  // Pairings opens on an overview of providers (CVG6), then drills in.
  await tabs.getByRole("tab", { name: /^Pairings/ }).click();
  const grid = page.getByRole("list", { name: "Providers and their usual scribes" });
  await expect(grid.getByRole("button").first()).toBeVisible();
  await shot(page, "coverage-pairings");
  await grid.getByRole("button").first().click();
  await expect(page.getByRole("button", { name: "All providers" })).toBeVisible();
  await expectAccessible(page);

  // Draft a week in three steps (CVG5).
  await tabs.getByRole("tab", { name: /^Draft a week/ }).click();
  await expect(page.getByRole("list", { name: "Steps" })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "coverage-draft");
});

test("assigning from Coverage shows Assigned with Undo, and batch assign reviews first", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/coverage");
  const assign = page.getByRole("button", { name: /^Assign \w+$/ }).first();
  await expect(assign).toBeVisible();
  await assign.click();
  const done = page.getByRole("status").filter({ hasText: /Assigned to/ });
  await expect(done).toBeVisible();
  await shot(page, "coverage-assigned-undo");
  await done.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText(/The shift is open again/)).toBeVisible();

  // Tick two gaps and review before anything saves (FIL9).
  const ticks = page.getByRole("checkbox", { name: /^Tick .* to assign/ });
  await expect(ticks.first()).toBeVisible();
  await ticks.nth(0).check();
  if ((await ticks.count()) > 1) await ticks.nth(1).check();
  await page.getByRole("button", { name: /^Review \d+ suggested/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: /^Assign \d+ shifts?\?/ })).toBeVisible();
  await page.waitForTimeout(400);
  await expectAccessible(page);
  await shot(page, "coverage-batch-review");
  await dialog.getByRole("button", { name: "Cancel" }).click();
});

test("Open Shifts stacks actions under the shift and labels its dropdowns @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/open-shifts");
  await expect(page.getByLabel("Assign to").first()).toBeVisible();
  await expect(page.getByLabel("How it's filled").first()).toBeVisible();
  await expect(page.getByText("Tick shifts to announce them")).toBeVisible();
  // PHO1: the shift's date stays on one line on a phone.
  const when = page.locator(".font-medium", { hasText: /·/ }).first();
  const box = await when.boundingBox();
  expect(box!.height).toBeLessThan(80);
  await expectAccessible(page);
  await shot(page, "open-shifts");

  // The bonus sits on the action row as a chip (FIL6).
  await page.getByRole("button", { name: /^(Add (\$\S+ )?bonus|\$\S+ bonus)/ }).first().click();
  await expect(page.getByRole("dialog").getByLabel("Bonus ($)")).toBeVisible();
  await page.waitForTimeout(400); // let the dialog finish fading in before checking contrast
  await expectAccessible(page);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

  // FIL8: what happened on a shift.
  const history = page.getByRole("button", { name: /^What happened/ }).first();
  if (await history.count()) {
    await history.click();
    await expect(page.getByText(/^(Opened|Posted by|Requested by)/).first()).toBeVisible();
  }
});

test("Approvals says what approving does and works from the keyboard", async ({ page }) => {
  await signIn(page, CHIEF);
  await page.goto("/approvals");
  const rows = page.getByRole("list", { name: "Waiting for approval" }).getByRole("listitem");
  if ((await rows.count()) === 0) {
    // Nothing waiting: no empty filter chips (CVG10).
    await expect(page.getByRole("group", { name: "Show" })).toHaveCount(0);
    return;
  }
  await expect(rows.first().getByText(/^(Approving|OK records)/)).toBeVisible();
  await expect(page.getByText(/J.*and.*K.*move/)).toBeVisible();
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("a");
  await expect(page.getByText(/^(Approving|OK'ing)/).first()).toBeVisible();
  await page.keyboard.press("u");
  await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expectAccessible(page);
  await shot(page, "approvals");
});

test("Time off has counts on its filters and blackouts behind a button @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/time-off");
  await expect(page.getByRole("button", { name: /^Needs coverage/ })).toBeVisible();
  await expect(page.getByLabel("Reason scribes see")).toHaveCount(0);
  await page.getByRole("button", { name: "Add blackout" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Reason scribes see")).toBeVisible();
  await page.waitForTimeout(400);
  await expectAccessible(page);
  await shot(page, "time-off-blackout");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expectAccessible(page);
  await shot(page, "time-off");
});

test("Time cards has no reminder settings and passes axe @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/time-cards");
  await expect(page.getByRole("heading", { name: "Time card corrections" })).toBeVisible();
  await expect(page.getByText("Time card reminders", { exact: false }).first()).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expectAccessible(page);
  await shot(page, "time-cards");
});

test("Review holds only suggestions and Tasks rows act in place", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/review");
  await expect(page.getByRole("link", { name: "People" }).last()).toHaveAttribute("href", "/people#leaving");
  await expect(page.getByText("LDA Requests due")).toHaveCount(0);
  await expectAccessible(page);
  await shot(page, "review");

  await page.goto("/tasks");
  await page.getByPlaceholder(/Add a task/).fill("Call the clinic about parking");
  await page.getByRole("button", { name: "Add task" }).click();
  const row = page.locator("div").filter({ hasText: /^Call the clinic about parking/ }).first();
  await expect(page.getByText("Added by", { exact: false }).first()).toBeVisible();
  await page.getByRole("button", { name: "Snooze until tomorrow: Call the clinic about parking" }).click();
  await expect(page.getByText("Due tomorrow").first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "tasks");
  await page.getByRole("button", { name: "Done: Call the clinic about parking" }).click();
  await expect(row).toHaveCount(0);
});
