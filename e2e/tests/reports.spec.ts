import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Workstream 8: reports, forecast and report emails, all on now that Settings > Features is gone. */
test("Metrics shows reports and the forecast; Settings previews the Monday briefing", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/metrics");
  await expect(page.getByRole("heading", { name: /^Coverage forecast/ })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await page.getByRole("tab", { name: "Divisions" }).click();
  await expect(page.getByRole("heading", { name: /^Divisions side by side/ })).toBeVisible();
  await page.getByRole("tab", { name: "Automation" }).click();
  await expect(page.getByText("Hours saved versus Humanity").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);

  await page.goto("/settings?page=reports");
  await page.getByRole("button", { name: "Preview mine" }).click();
  await expect(page.getByRole("dialog").getByText("OPEN SHIFTS THIS WEEK", { exact: false })).toBeVisible();
  await expectAccessible(page);
});
