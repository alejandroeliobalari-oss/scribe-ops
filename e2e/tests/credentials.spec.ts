import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, inDays, signIn } from "./helpers";

/** Screenshots for the PR go here when SHOTS is set (readiness WS3, docs/adr/0057). */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

test.describe.configure({ mode: "serial" });

test("an admin lets scribes add their own TB test", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings?page=attendance");
  await expect(page.getByText("Credentials", { exact: true }).first()).toBeVisible();
  const own = page.getByRole("switch", { name: "Scribes add their own TB test" });
  await own.scrollIntoViewIfNeeded();
  await own.click();
  await expect(own).toBeChecked();
  // Uploads need a document store; the switch for it waits for "Scribes add it".
  await expect(page.getByRole("switch", { name: "TB test needs a photo or PDF" })).toBeEnabled();
  await expectAccessible(page);
  await page.getByRole("heading", { name: "Credentials" }).scrollIntoViewIfNeeded();
  await shot(page, "settings-credentials");
});

test("a scribe adds their TB test, and it waits for approval", async ({ page }) => {
  await signIn(page, SCRIBE);
  await page.goto("/me#credentials");
  const section = page.locator("#credentials");
  await expect(section.getByText("TB test", { exact: true })).toBeVisible();
  // Managers-only credentials say who adds them.
  await expect(section.getByText("Your Chief Scribe adds this one").first()).toBeVisible();
  await section.getByRole("button", { name: /Add it.*TB test/ }).click();
  await section.getByLabel("Date done or issued").fill(inDays(-5));
  await expectAccessible(page);
  await section.scrollIntoViewIfNeeded();
  await shot(page, "portal-credentials-form");
  await section.getByRole("button", { name: "Send for approval" }).click();
  await expect(section.getByText(/Waiting for approval/)).toBeVisible();
  await expectAccessible(page);
  await page.setViewportSize({ width: 412, height: 915 });
  await section.scrollIntoViewIfNeeded();
  await shot(page, "portal-credentials-phone");
});

test("an admin approves it on Approvals and it counts", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/approvals");
  const row = page.getByText("added their TB test").first();
  await expect(row).toBeVisible();
  await expect(page.getByText(/Approving records Sam's TB test/)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "approvals-credential");
  await page.getByRole("button", { name: "Approve: Sam Rivera" }).first().click();
  await expect(page.getByText("added their TB test")).toHaveCount(0, { timeout: 10_000 });

  await page.goto("/people?tab=requirements");
  await expect(page.getByRole("tab", { name: /Credentials/ })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "people-credentials");

  await page.goto("/import");
  await expect(page.getByText(/credential dates too/)).toBeVisible();
});
