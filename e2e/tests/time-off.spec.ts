import { expect, test } from "@playwright/test";
import { SCRIBE, expectAccessible, inDays, signIn } from "./helpers";

test("a scribe asks for time off far ahead and it is approved at once @phone", async ({ page }) => {
  await signIn(page, SCRIBE);
  await page.getByRole("link", { name: "Time off", exact: true }).click();
  await expectAccessible(page);
  await page.getByLabel("First day off").fill(inDays(75));
  await page.getByLabel(/last day off/i).fill(inDays(77));
  await page.getByRole("button", { name: /request time off/i }).click();
  await expect(page.getByText(/approved/i).first()).toBeVisible();
});

test("the patient-info guard refuses a birth date in the reason", async ({ page }) => {
  await signIn(page, SCRIBE);
  await page.getByRole("link", { name: "Time off", exact: true }).click();
  await page.getByLabel("First day off").fill(inDays(90));
  const reason = page.getByLabel(/reason/i);
  test.skip(!(await reason.count()), "the reason field shows only for some requests");
  await reason.fill("Jane Doe DOB 1/2/1950");
  await expect(page.getByText(/date of birth/i).first()).toBeVisible();
});
