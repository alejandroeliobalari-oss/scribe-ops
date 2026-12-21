import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

test("Settings has no Features page, keeps its own switches, and pages are accessible", async ({ page }) => {
  // Ten full axe scans in one test: on CI runners this sits right at the 30 s default, so give it room.
  test.slow();
  await signIn(page, ADMIN);
  await page.goto("/settings");
  await expect(page.getByText("Your devices", { exact: true })).toBeVisible();
  await expect(page.getByText("Feature Flags", { exact: true })).toHaveCount(0);
  await expectAccessible(page);
  // The switches that remain start off.
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Security" }).click();
  await expect(page.getByLabel("Sign people out when idle")).not.toBeChecked();
  await expect(page.getByLabel("Nightly copies to Cloudflare R2")).not.toBeChecked();
  await expectAccessible(page);
  await page.goto("/settings?page=reports");
  await expect(page.getByLabel("Monthly provider pulse on the 1st")).not.toBeChecked();
  await expectAccessible(page);
  for (const path of ["/", "/time-off", "/tasks", "/scribes", "/providers", "/sites", "/activity"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    await expectAccessible(page);
  }
});

test("defaults that were fixed in code can be changed in Settings (docs/adr/0052) @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings?page=clients");
  await expect(page.getByRole("heading", { name: "Client health score" })).toBeVisible();
  const weight = page.getByLabel("Call-outs", { exact: true });
  await expect(weight).not.toHaveValue("");
  // The desktop and phone runs share one database, so pick a value that differs from what's there.
  const target = (await weight.inputValue()) === "20" ? "25" : "20";
  await expectAccessible(page);
  // A value that clashes with another is caught before saving.
  // Typed key by key: Playwright's fill() on these number boxes doesn't reach React's onChange.
  const type = async (box: typeof weight, text: string) => {
    await box.click();
    await box.press("ControlOrMeta+a");
    await box.pressSequentially(text);
    await box.blur();
  };
  const amber = page.getByLabel("Needs a look from");
  await type(amber, "95");
  await expect(page.getByText('"Needs a look from" must be lower than "Healthy from".')).toBeVisible();
  await type(amber, "60");
  await type(weight, target);
  const card = page.locator("#settings-client-health");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Client health score saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Call-outs", { exact: true })).toHaveValue(target);
  await expect(page.getByText("Changed from 15 points.")).toBeVisible();
  // The other pages show their own cards.
  await page.goto("/settings?page=portal");
  await expect(page.getByRole("heading", { name: "Pick up, check-out and shout-outs" })).toBeVisible();
  await page.goto("/settings?page=schedule");
  await expect(page.getByLabel("Write times as")).toHaveValue("full");
  await expectAccessible(page);
});
