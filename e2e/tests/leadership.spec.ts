import { expect, test } from "@playwright/test";
import { CHIEF, ADMIN, expectAccessible, signIn } from "./helpers";

/**
 * Senior Chief and leadership tools (round-three ideas WS7, docs/adr/0048): the weekly check-in
 * pack, the regular scribe board, division goals, end-of-day summaries and the preference sheet
 * summary on a provider.
 */
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test("the Senior Chief opens a chief's check-in pack and adds a topic @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/leadership");
  await expect(page.getByRole("heading", { name: "Demo Chief Scribe: weekly check-in" })).toBeVisible();
  await expect(page.getByText("Fill rate", { exact: true })).toBeVisible();
  const topic = `Talk about Fridays ${test.info().project.name}`;
  await page.getByLabel("Add a topic").fill(topic);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("list", { name: "Topics to raise" }).getByText(topic)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "leadership-pack");
});

test("set a division goal and see it on the goals tab @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/leadership#goals");
  await page.getByRole("button", { name: "Add goal" }).click();
  const dialog = page.getByRole("dialog", { name: "Division goal" });
  await dialog.getByLabel("Division").selectOption({ label: "South" });
  await dialog.getByLabel("Measure").selectOption({ label: "Call-outs" });
  await dialog.getByLabel(/Target/).fill("3");
  await dialog.getByRole("button", { name: "Save goal" }).click();
  await expect(page.getByRole("list", { name: "Division goals" }).getByText("Call-outs")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "leadership-goals");
});

test("name a backup on the regular scribe board", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/leadership#board");
  await expect(page.getByRole("list", { name: "Providers and their scribes" })).toBeVisible();
  await page.getByRole("button", { name: "Change Dr. Avery Lin's backup scribe" }).click();
  const dialog = page.getByRole("dialog", { name: /Backup scribe for Dr. Avery Lin/ });
  await dialog.getByLabel("Scribe").selectOption({ label: "Jamie Brooks" });
  await dialog.getByRole("button", { name: "Save backup" }).click();
  await expect(page.getByText("Jamie Brooks is now Dr. Avery Lin's backup.")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "leadership-board");
});

test("a chief edits and sends their end-of-day summary @phone", async ({ page }) => {
  await signIn(page, CHIEF);
  await page.goto("/leadership#day");
  const summary = page.getByLabel("Summary");
  await expect(summary).not.toHaveValue("");
  await summary.fill(`Quiet day in North. ${test.info().project.name}`);
  await page.getByRole("button", { name: /Send to Senior Chief|Send update/ }).click();
  await expect(page.getByText("Sent to the Senior Chief.")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "leadership-day");
});

test("summarize a provider's preference sheet and approve it", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/providers");
  await page.getByText("Dr. Morgan Reyes").first().click();
  const section = page.getByRole("region", { name: /Preference sheet in 5 points/ });
  await section.getByLabel("From").selectOption({ label: "Pasted text" });
  await section.getByLabel("Preference sheet text").fill("Uses the SOAP note template.\nKeep the HPI short and in order.\nPend all orders for review.");
  await section.getByRole("button", { name: "Create summary" }).click();
  await expect(section.getByLabel("Point 1")).toHaveValue(/SOAP/);
  await section.getByRole("button", { name: "Approve for scribes" }).click();
  await expect(section.getByText("Scribes see this")).toBeVisible();
  await shot(page, "leadership-preference-summary");
});
