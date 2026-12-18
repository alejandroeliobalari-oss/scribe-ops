import { expect, test } from "@playwright/test";
import { ADMIN, CHIEF, expectAccessible, signIn } from "./helpers";

/** The home dashboard on Today (docs/adr/0038): glance, tasks, schedule, coming up, open shifts ahead, metrics. */
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test("Today dashboard: every section shows, tasks can be done, sections can be hidden @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  // A task due today shows in My tasks, first.
  const title = `Dashboard check ${Date.now()}`;
  await page.request.post("/api/tasks", { data: { title, dueDate: new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }) } });
  await page.goto("/today");

  const glance = page.getByRole("region", { name: "Today at a glance" });
  for (const label of ["Shifts today", "Working now", "Open today", "Call-outs", "Not clocked in", "Time off today"]) await expect(glance.getByText(label)).toBeVisible();
  await expect(page.getByRole("region", { name: "My tasks" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Today's schedule" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Coming up, next 7 days" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Open shifts, next 14 days" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Open shifts per day" }).getByRole("listitem")).toHaveCount(14);
  const metrics = page.getByRole("region", { name: "This pay period" });
  await expect(metrics.getByText("Fill rate")).toBeVisible();
  await expect(metrics.getByText(/compared with/)).toBeVisible();
  // No Google account in e2e: the schedule offers to connect one.
  await expect(page.getByRole("link", { name: /Connect Google Calendar|Allow calendar access/ })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "today-dashboard");

  // Done from Today.
  const tasks = page.getByRole("list", { name: "My tasks" });
  await expect(tasks.getByText(title)).toBeVisible();
  await tasks.getByRole("button", { name: `Mark done: ${title}` }).click();
  await expect(page.getByText(`Done: ${title}.`)).toBeVisible();
  await expect(tasks.getByText(title)).toHaveCount(0);

  // Hide a section, then reset.
  await page.getByRole("button", { name: "Customize" }).click();
  const dialog = page.getByRole("dialog", { name: "Customize Today" });
  await dialog.getByRole("list", { name: "Sections" }).getByLabel("This pay period").uncheck();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("region", { name: "This pay period" })).toHaveCount(0);
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("dialog", { name: "Customize Today" }).getByRole("button", { name: "Reset" }).click();
  await expect(page.getByRole("region", { name: "This pay period" })).toBeVisible();
});

test("Today dashboard for a Chief Scribe: tasks and open shifts come before the numbers", async ({ page }) => {
  await signIn(page, CHIEF);
  await page.goto("/today");
  const tasks = page.getByRole("region", { name: "My tasks" });
  const metrics = page.getByRole("region", { name: "This pay period" });
  await expect(tasks).toBeVisible();
  await expect(metrics).toBeVisible();
  const [t, m] = await Promise.all([tasks.boundingBox(), metrics.boundingBox()]);
  expect(t!.y).toBeLessThan(m!.y);
  await shot(page, "today-dashboard-chief");
});
