import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

/** Screenshots for the PR go here when SHOTS is set (workstream 7). */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

test("an admin turns on attendance, people and provider tools and sees their pages", async ({ page }) => {
  await signIn(page, ADMIN);
  for (const key of ["attendance", "people_tools", "provider_tools", "overtime_approval"]) {
    const status = await page.evaluate(
      async (k) => (await fetch(`/api/flags/${k}`, { method: "PUT", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ divisionId: null, enabled: true }) })).status,
      key,
    );
    expect(status, key).toBe(200);
  }
  await page.goto("/attendance");
  await expect(page.getByRole("heading", { name: "Attendance" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "attendance-today");
  await page.getByRole("tab", { name: "Timesheet" }).click();
  await expect(page.getByRole("tabpanel")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "attendance-timesheet");

  await page.goto("/people");
  await expect(page.getByRole("heading", { name: "Onboarding and people" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "people-onboarding");
  await page.getByRole("tab", { name: "Requirements" }).click();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "people-requirements");

  await page.goto("/training");
  await expect(page.getByRole("heading", { name: "Training" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "training");

  await page.goto("/settings");
  await expect(page.getByText("Clock-in types", { exact: false }).first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "settings-attendance");
});

test("a scribe clocks in for a staff meeting from the portal @phone", async ({ page }) => {
  await signIn(page, SCRIBE);
  await expect(page.getByText("Clock in and out")).toBeVisible();
  await page.getByLabel("What for").selectOption({ label: "Staff meeting" });
  await shot(page, "portal-clock");
  await expectAccessible(page);
  // Scoped to the "something else" section: when the seeded scribe's shift is in its clock-in
  // window (depends on the time of day the suite runs), that shift has its own Clock in button.
  await page.getByText("Clock in for something else").locator("..").getByRole("button", { name: "Clock in" }).click();
  await expect(page.getByRole("button", { name: "Clock out" })).toBeVisible();
  await page.getByRole("button", { name: "Clock out" }).click();
  await expect(page.getByText("Clock in for something else")).toBeVisible();
});

test("the admin sees the staff meeting on Review hours", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/attendance");
  await page.getByRole("tab", { name: "Review hours" }).click();
  await expect(page.getByText("Staff meeting").first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "attendance-review");
});
