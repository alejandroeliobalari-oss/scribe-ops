import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Multi-company M2 (docs/adr/0068): the company's time zone in Settings > Company, and pages following it. */
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test.describe("company time zone", () => {
  test.use({ timezoneId: "America/New_York" });
  test("Settings > Company changes the zone; Today and the hour labels follow it @phone", async ({ page }) => {
    await signIn(page, ADMIN);
    await page.goto("/settings?page=company");
    const field = page.getByLabel("Company time zone");
    await expect(field).toBeVisible();
    await expect(field).toHaveValue(/Eastern time/);
    await expectAccessible(page);
    await field.click();
    await field.fill("Pacific");
    await page.getByRole("option", { name: /Pacific time/ }).click();
    await expect(page.getByText("Time zone set to Pacific time.")).toBeVisible();
    await shot(page, "settings-company-time-zone");

    // A manager on an Eastern device now sees the Pacific note, and hour settings say Pacific.
    await page.goto("/today");
    await expect(page.getByText(/follow Pacific time/).first()).toBeVisible();
    await shot(page, "today-pacific-note");
    await page.goto("/settings?page=messaging");
    await expect(page.getByText("Send the daily email at (Pacific)")).toBeVisible();
  });

  // Back to Eastern, pass or fail, so the rest of the suite sees the seed's zone.
  test.afterEach(async ({ page }) => {
    await page.evaluate(() => fetch("/api/company/time-zone", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ timezone: "America/New_York" }), credentials: "include" }));
  });
});
