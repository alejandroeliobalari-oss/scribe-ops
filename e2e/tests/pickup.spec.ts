import { expect, test } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

test("a scribe asks for an open shift and a manager approves it", async ({ browser }) => {
  const scribe = await (await browser.newContext()).newPage();
  await signIn(scribe, SCRIBE);
  // The tab, not the "Pick up shifts" button the schedule shows when the scribe has no upcoming shifts (late in the day).
  await scribe.getByRole("link", { name: "Pick up", exact: true }).click();
  // The smallest block holding both the provider and its button.
  const row = scribe.locator("li, div").filter({ hasText: "Dr. Riley Okafor" }).filter({ has: scribe.getByRole("button") }).last();
  await expect(row).toBeVisible();
  await expectAccessible(scribe);
  await row.getByRole("button", { name: /request/i }).click();
  await expect(row.getByText(/requested|waiting|pending/i)).toBeVisible();

  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, ADMIN);
  await admin.getByRole("link", { name: "Open Shifts" }).first().click();
  await expectAccessible(admin);
  await admin.getByRole("button", { name: "Assign Sam" }).click();
  await expect(admin.getByText("Dr. Riley Okafor")).toHaveCount(0);

  await scribe.getByRole("link", { name: /schedule/i }).click();
  // When it's the scribe's next shift it also shows on the prep card, so look for at least one.
  await expect(scribe.getByText("Dr. Riley Okafor").first()).toBeVisible();
});
