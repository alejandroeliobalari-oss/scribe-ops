import { expect, test, type Page } from "@playwright/test";
import { ADMIN, closeWhatsNew, expectAccessible, signIn } from "./helpers";

/** Screenshots for the PR go here when SHOTS is set (round two workstream 8). */
const shot = async (page: Page, name: string, project: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${project}-${name}.png`, fullPage: true });
};

/** Round two workstream 8: System health (data health, jobs and limits, settings history, access review, handover). */
test("System health: fix data, put a setting back, review access and hand over @phone", async ({ page }, info) => {
  const p = info.project.name;
  await signIn(page, ADMIN);

  // Data health: a Site without an address shows, with a link to fix it.
  await page.goto("/system#data");
  await expect(page.getByRole("heading", { name: "System health", level: 1 })).toBeVisible();
  await closeWhatsNew(page);
  const group = page.locator("details").filter({ hasText: "Sites without an address" });
  await expect(group).toBeVisible();
  await group.locator("summary").click();
  await expectAccessible(page);
  await shot(page, "data-health", p);
  await group.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/sites/);

  // Settings history: a save shows who changed what, and Put back undoes it.
  await page.evaluate(async () => {
    for (const weeklyHoursLimit of [40, 38]) {
      await fetch("/api/schedule/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ weeklyHoursLimit, dailyHoursLimit: null }) });
    }
  });
  await page.goto("/system#history");
  const change = page.getByRole("listitem").filter({ hasText: "weekly hours limit" }).first();
  await expect(change).toContainText("38");
  await expectAccessible(page);
  await shot(page, "settings-history", p);
  await change.getByRole("button", { name: "Put back" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Put back" }).click();
  await expect(page.getByText("Schedule put back").first()).toBeVisible();
  const limit = await page.evaluate(async () => ((await (await fetch("/api/schedule/settings")).json()) as { weeklyHoursLimit: number }).weeklyHoursLimit);
  expect(limit).toBe(40);

  // Jobs and limits: Gmail is counted by Roster; Cloudflare explains how to connect.
  await page.getByRole("tab", { name: "Jobs and limits" }).click();
  await expect(page.getByRole("heading", { name: "Free-plan limits today" })).toBeVisible();
  await expect(page.getByText("Gmail emails sent")).toBeVisible();
  await expect(page.getByText("Account Analytics: Read")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "jobs-limits", p);

  // Access review: keep yourself.
  await page.getByRole("tab", { name: "Access review" }).click();
  const me = page.getByRole("listitem").filter({ hasText: "Demo Senior Chief" });
  await me.getByRole("button", { name: "Keep" }).click();
  await expect(me.getByText(/Kept by/)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "access-review", p);

  // Handover: preview what would move from the Chief Scribe to the Senior Chief.
  await page.getByRole("tab", { name: "Handover" }).click();
  await page.getByLabel("From", { exact: true }).selectOption({ label: "Demo Chief Scribe · Chief Scribe" });
  await page.getByLabel("To", { exact: true }).selectOption({ label: "Demo Senior Chief · Senior Chief Scribe" });
  await page.getByRole("button", { name: "Check what moves" }).click();
  await expect(page.getByText(/Divisions: North/)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "handover", p);
});
