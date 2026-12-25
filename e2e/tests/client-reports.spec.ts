import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CHIEF, expectAccessible, signIn } from "./helpers";

/** Round two, workstream 6 (docs/adr/0030): clients, the business review pack, the report builder, commitments, team metrics and the new site checklist. */

async function shot(page: Page, name: string) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
}

test("clients, the business review pack and the report builder", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/clients#setup");
  await page.getByRole("button", { name: "Add client" }).click();
  await page.getByLabel("Client name").fill("Mercy Health");
  await page.getByRole("checkbox", { name: "North Clinic" }).check();
  await page.getByRole("checkbox", { name: "Central Hospital ED" }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mercy Health" })).toBeVisible();
  await page.goto("/reports?tab=clients");
  await expectAccessible(page);
  await shot(page, "clients");

  await page.getByRole("tab", { name: "Business review" }).click();
  await page.getByLabel("Quarter").selectOption({ index: 0 });
  await page.getByRole("link", { name: "Open the pack" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mercy Health" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Coverage by month" })).toBeVisible();
  await expect(page.getByText("Fill rate", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "business-review");

  await page.goto("/reports");
  await page.getByLabel("Group by").selectOption("client");
  await page.getByRole("switch", { name: "Compare with the same dates last year" }).click();
  await expect(page.getByRole("columnheader", { name: "Shifts last year" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Mercy Health" })).toBeVisible();
  await page.getByLabel("Report name").fill("Coverage by client");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: /Coverage by client/ })).toBeVisible();
  await expect(page.getByText("Live Google Sheet", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "report-builder");
  // Leave no client behind: with a client, scribes are walled off by client (docs/adr/0035), which later specs don't expect.
  const ids = await page.evaluate(async () => ((await (await fetch("/api/client-reports/clients")).json()) as { id: string }[]).map((c) => c.id));
  for (const id of ids) expect(await page.evaluate(async (i) => (await fetch(`/api/client-reports/clients/${i}`, { method: "DELETE" })).status, id)).toBe(204);
});

test("coverage commitments and team metrics on Metrics", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/metrics");
  const card = page.locator("#commitments");
  await card.getByLabel("Target for").selectOption("provider");
  await card.getByLabel("Provider").selectOption({ label: "Dr. Jordan Patel" });
  await card.getByLabel("Target coverage percent").fill("100");
  await card.getByRole("button", { name: "Set target" }).click();
  await expect(card.getByRole("button", { name: "Remove the target for Dr. Jordan Patel" })).toBeVisible();
  await page.getByRole("tab", { name: "People" }).click();
  await expect(page.getByRole("heading", { name: /^Utilization/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Chief workload/ })).toBeVisible();
  await page.getByRole("tab", { name: "Divisions" }).click();
  await expect(page.getByRole("heading", { name: /^Publish lead time/ })).toBeVisible();
  await page.getByRole("switch", { name: "Compare with last year" }).click();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "metrics");
});

test("chief scribes don't see the chief workload comparison", async ({ page }) => {
  await signIn(page, CHIEF);
  await page.goto("/metrics#divisions");
  await expect(page.getByRole("heading", { name: /^Publish lead time/ })).toBeVisible();
  await page.getByRole("tab", { name: "People" }).click();
  await expect(page.getByRole("heading", { name: /^Utilization/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Chief workload/ })).toBeHidden();
  expect(await page.evaluate(async () => (await fetch("/api/client-reports/team/workload")).status)).toBe(404);
});

test("a new site gets a checklist", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/sites");
  await page.getByRole("button", { name: "Add site" }).click();
  const add = page.getByRole("dialog", { name: "Add site" });
  await add.getByLabel("Site name").fill("Lakeside Clinic");
  await add.getByRole("button", { name: "Add site" }).click();
  const section = page.getByRole("region", { name: "Lakeside Clinic" });
  await expect(section.getByText("0 of 4 done")).toBeVisible();
  await section.getByRole("checkbox", { name: "Badges arranged for scribes" }).click();
  await expect(section.getByText("1 of 4 done")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "site-checklist");
});

test("reports and the pack work on a phone @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/reports");
  await expect(page.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();
  await expectAccessible(page);
  // Nothing on the page may scroll sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await shot(page, "phone-reports");
  await page.goto("/metrics");
  await expect(page.locator("#commitments")).toBeVisible();
  await shot(page, "phone-metrics");
});
