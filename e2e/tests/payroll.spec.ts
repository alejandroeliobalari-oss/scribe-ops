import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, inDays, signIn } from "./helpers";

/** Time off, attendance and payroll round two (workstream 4). Screenshots for the PR go to SHOTS when set. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

/** Attendance screens were behind a switch before switches were removed; turn it on where the switch still exists. */
async function attendanceOn(page: Page) {
  await page.evaluate(async () => {
    await fetch("/api/flags/attendance", { method: "PUT", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ divisionId: null, enabled: true }) });
  });
}

test("a scribe asks for part of a day off and sends a leave notice @phone", async ({ page }, info) => {
  // Desktop and phone runs share one database: the phone run's leave starts later so they don't overlap.
  const offset = info.project.name === "phone" ? 60 : 0;
  await signIn(page, SCRIBE);
  // A day with one of Sam's shifts, at least three weeks out (short notice, not a call-out).
  const day = await page.evaluate(async (after) => {
    const list = (await (await fetch("/api/portal/shifts", { credentials: "include" })).json()) as { startsAt: string; status: string; timeOff: unknown }[];
    const s = list.find((x) => x.status === "assigned" && !x.timeOff && x.startsAt.slice(0, 10) >= after);
    return s ? new Date(s.startsAt).toLocaleDateString("en-CA") : null;
  }, inDays(21));
  await page.getByRole("link", { name: "Time off", exact: true }).click();
  await page.getByLabel("First day off").fill(day ?? inDays(22));
  await page.getByText("Only part of the day").click();
  await page.getByLabel("From").fill("12:00");
  await page.getByLabel("Until").fill("14:00");
  await page.getByLabel(/kind of time off/i).selectOption({ label: "Appointment" });
  await expect(page.getByText(/other scribes never see it/i)).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "portal-partial-day");
  await page.getByRole("button", { name: /request time off/i }).click();
  await expect(page.getByText("12:00 to 14:00").first()).toBeVisible();

  // 40 days is a leave of absence: Workday steps, and the shifts are held as Pending leave.
  await page.getByLabel("First day off").fill(inDays(100 + offset));
  await page.getByLabel(/last day off/i).fill(inDays(139 + offset));
  await expect(page.getByText(/decided in Workday/i)).toBeVisible();
  await expect(page.getByText(/Request Leave of Absence/i)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "portal-leave-steps");
  await page.getByRole("button", { name: "Send leave notice" }).click();
  await expect(page.getByText("Waiting for Workday").first()).toBeVisible();
  await shot(page, "portal-leave-sent");
});

test("a manager records Workday's answer on a leave", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/time-off");
  await page.getByRole("button", { name: "Leaves" }).click();
  await expect(page.getByRole("button", { name: "Leaves" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Waiting for Workday").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  // Move the pointer off the pressed filter: its hover tint isn't what readers see at rest.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  await expectAccessible(page);
  await shot(page, "admin-leave");
  await page.getByRole("button", { name: "Approved in Workday" }).first().click();
  await expect(page.getByText(/Leave recorded as approved/i)).toBeVisible();
});

test("a manager sets pay holidays and points, then checks the pay period close", async ({ page }) => {
  await signIn(page, ADMIN);
  await attendanceOn(page);
  await page.goto("/settings");
  const year = new Date().getFullYear();
  await page.getByRole("button", { name: `Add US holidays for ${year}` }).click();
  await expect(page.getByText("Thanksgiving").first()).toBeVisible();
  await page.getByLabel("Use attendance points").click();
  await page.getByLabel("Clocking in earlier than the window").selectOption("flag");
  await page.locator('[data-slot="card"]', { hasText: "Early clock-ins, clock-outs and points" }).getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Attendance rules saved")).toBeVisible();
  await page.getByText("Pay holidays").scrollIntoViewIfNeeded();
  await shot(page, "settings-attendance-rules");

  await page.goto("/attendance?tab=close");
  await expect(page.getByText(/closes|closed/).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "attendance-close");
  await page.getByRole("button", { name: /sign off/i }).first().click();
  await expect(page.getByText("Signed off").first()).toBeVisible();

  await page.goto("/attendance?tab=points");
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(/roll off after/i)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "attendance-points");

  // Phone width (Ale uses Android): the checklist stacks into one column.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/attendance?tab=close");
  await expect(page.getByText(/closes|closed/).first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "attendance-close-phone");
});
