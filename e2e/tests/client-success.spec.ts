import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/**
 * Senior Account Manager tools (ideas round three, workstream 4, docs/adr/0045): the all-clients
 * overview with health, and a client's page with concerns, meetings, new providers, staffing
 * risk and dates. Desktop only: it adds and deletes a Client, which would race a parallel phone
 * run; the phone layout is checked by resizing. Screenshots go to SHOTS when set.
 */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

test("account manager: overview, health, concerns, meetings, pipeline and dates", async ({ page }) => {
  await signIn(page, ADMIN);
  try {
    await page.goto("/clients#setup");
    await page.getByRole("button", { name: "Add client" }).click();
    await page.getByLabel("Client name").fill("University of Miami");
    await page.getByRole("checkbox", { name: "North Clinic", exact: true }).check();
    await page.getByRole("checkbox", { name: "Central Hospital ED", exact: true }).check();
    await page.getByRole("checkbox", { name: "North", exact: true }).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("heading", { name: "University of Miami" })).toBeVisible();

    // Overview: one row per client with its health.
    await page.getByRole("tab", { name: "Overview" }).click();
    const table = page.getByRole("table", { name: "All clients" });
    await expect(table.getByRole("link", { name: "University of Miami" })).toBeVisible();
    await expect(table.getByText(/Healthy|Needs a look|At risk/).first()).toBeVisible();
    await expectAccessible(page);
    await shot(page, "clients-overview-desktop");

    // The client's page.
    await table.getByRole("link", { name: "University of Miami" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "University of Miami" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "What's affecting health" })).toBeVisible();
    await page.getByLabel("Contract renewal").fill("2027-01-02");
    await page.getByRole("button", { name: "Save dates" }).click();
    await expect(page.getByText("Dates saved.")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "client-health-desktop");

    // Concerns: log one, then resolve it with a note the client can see.
    await page.getByRole("tab", { name: "Concerns" }).click();
    await page.getByRole("button", { name: "Log a concern" }).click();
    await page.getByLabel("What's the concern?").fill("Friday clinics were short twice");
    await page.getByRole("button", { name: "Save concern" }).click();
    await expect(page.getByText("Concern logged.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Open (1)" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Concerns/ })).toContainText("1");
    await expectAccessible(page);
    await shot(page, "client-concerns-desktop");
    await page.getByRole("button", { name: "Update Friday clinics were short twice" }).click();
    await page.getByLabel("Status").selectOption("resolved");
    await page.getByLabel("What the client sees").fill("Fridays now have a standby scribe.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Resolved (1)" })).toBeVisible();

    // Meetings: a follow-up date adds a task.
    await page.getByRole("tab", { name: "Meetings" }).click();
    await page.getByRole("button", { name: "Log a meeting or call" }).click();
    await page.getByLabel("Who was there").fill("Practice manager");
    await page.getByLabel("Notes").fill("Happy with coverage. Asked about a new cardiologist in March.");
    await page.getByLabel("Follow up about").fill("send the hiring plan");
    await page.getByLabel("Follow up on").fill("2027-01-05");
    await page.getByRole("button", { name: "Save meeting" }).click();
    await expect(page.getByText("Saved, with a follow-up task.")).toBeVisible();
    await expect(page.getByText(/Follow up .*send the hiring plan/)).toBeVisible();
    await expectAccessible(page);
    await shot(page, "client-meetings-desktop");

    // New providers: from requested to hiring.
    await page.getByRole("tab", { name: "New providers" }).click();
    await page.getByRole("button", { name: "Add a requested provider" }).click();
    await page.getByLabel("Provider", { exact: true }).fill("New cardiologist");
    await page.getByLabel("Specialty").fill("Cardiology");
    await page.getByRole("button", { name: "Add provider" }).click();
    await expect(page.getByText("Added as requested.")).toBeVisible();
    await page.getByLabel("Stage for New cardiologist").selectOption("hiring");
    await expect(page.getByText(/Hiring · 0 days/)).toBeVisible();
    await expectAccessible(page);
    await shot(page, "client-pipeline-desktop");

    await page.getByRole("tab", { name: "Staffing risk" }).click();
    await expect(page.locator("main")).toContainText(/scribe|risks/i);
    await expectAccessible(page);
    await shot(page, "client-risk-desktop");

    // The business review pack lists open concerns; the follow-up is on Tasks.
    await page.goto("/tasks");
    await expect(page.getByText("Follow up with University of Miami: send the hiring plan")).toBeVisible();

    // Phone width.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/clients");
    await expect(page.getByRole("link", { name: "University of Miami" })).toBeVisible();
    await expectAccessible(page);
    await shot(page, "clients-overview-phone");
    await page.getByRole("link", { name: "University of Miami" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "University of Miami" })).toBeVisible();
    await expectAccessible(page);
    await shot(page, "client-health-phone");
    await page.getByRole("tab", { name: "Concerns" }).click();
    await expect(page.getByRole("heading", { name: "Resolved (1)" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Concerns" })).toHaveAttribute("aria-selected", "true");
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    await shot(page, "client-concerns-phone");
  } finally {
    const ids = await page.evaluate(async () => ((await (await fetch("/api/client-reports/clients")).json()) as { id: string }[]).map((c) => c.id));
    for (const id of ids) await page.evaluate(async (i) => (await fetch(`/api/client-reports/clients/${i}`, { method: "DELETE" })).status, id);
  }
});
