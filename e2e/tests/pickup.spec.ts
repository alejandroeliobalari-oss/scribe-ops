import { expect, test } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

test("a scribe asks for an open shift and a manager approves it", async ({ browser }) => {
  const scribe = await (await browser.newContext()).newPage();
  await signIn(scribe, SCRIBE);
  // Exact: after 22:00 UTC Sam's seeded shift is over and the schedule's empty state adds a "Pick up shifts" link.
  await scribe.getByRole("link", { name: "Pick up", exact: true }).click();
  // The smallest block holding both the provider and its button.
  const row = scribe.locator("li, div").filter({ hasText: "Dr. Riley Okafor" }).filter({ has: scribe.getByRole("button") }).last();
  await expect(row).toBeVisible();
  await expectAccessible(scribe);
  await row.getByRole("button", { name: /request/i }).click();
  // The badge and the "what happens next" steps both say it.
  await expect(row.getByText(/requested|waiting|pending/i).first()).toBeVisible();

  const admin = await (await browser.newContext()).newPage();
  await signIn(admin, ADMIN);
  await admin.getByRole("link", { name: "Open Shifts" }).first().click();
  await expectAccessible(admin);
  await admin.getByRole("button", { name: "Assign Sam" }).click();
  await expect(admin.getByText("Dr. Riley Okafor")).toHaveCount(0);

  await scribe.getByRole("link", { name: /schedule/i }).click();
  // .first(): when it is Sam's next shift, the prep card names the provider too.
  await expect(scribe.getByText("Dr. Riley Okafor").first()).toBeVisible();
});
