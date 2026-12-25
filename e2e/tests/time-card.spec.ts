import { expect, test } from "@playwright/test";
import { CHIEF, SCRIBE, expectAccessible, signIn } from "./helpers";

test("a scribe sends a time card correction from the portal @phone", async ({ page }) => {
  await signIn(page, SCRIBE);
  await page.getByRole("link", { name: "Requests", exact: true }).click();
  await page.getByRole("link", { name: "Time card", exact: true }).click();
  await expect(page.getByText(/^Corrections are due .* at/)).toBeVisible();
  await expectAccessible(page);
  // Recent shifts are rows with their clocked times (PRT10): tap one to correct it.
  await page.getByRole("group", { name: "Shift" }).getByRole("radio").first().check();
  await page.getByLabel("Clocked out").fill("18:30");
  await page.getByLabel("What happened").selectOption("stayed_late");
  await page.getByLabel(/details for your chief/i).fill("Clinic ran over");
  await page.getByRole("button", { name: "Send to chief scribe" }).click();
  await expect(page.getByText("Waiting for approval").first()).toBeVisible();
});

test("the chief scribe approves it", async ({ page }) => {
  await signIn(page, CHIEF);
  await page.goto("/time-cards");
  await expect(page.getByText("Sam Rivera").first()).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Approve" }).first().click();
  await page.getByRole("radio", { name: "Decided" }).or(page.getByRole("button", { name: "Decided" })).first().click();
  await expect(page.getByText(/approved by/i).first()).toBeVisible();
});
