import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Workstream 8: reports, forecast and report emails, all on now that Settings > Features is gone. */
test("Metrics shows reports and the forecast; Settings previews the Monday briefing", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/metrics");
  await expect(page.getByText("Divisions side by side")).toBeVisible();
  await expect(page.getByText("Coverage forecast")).toBeVisible();
  await expect(page.getByText("Hours saved versus Humanity")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);

  await page.goto("/settings");
  await page.getByRole("button", { name: "Preview mine" }).click();
  await expect(page.getByRole("dialog").getByText("OPEN SHIFTS THIS WEEK", { exact: false })).toBeVisible();
  await expectAccessible(page);
});
