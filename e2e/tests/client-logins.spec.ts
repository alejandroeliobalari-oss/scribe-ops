import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Client logins and the client metrics dashboard (docs/adr/0036). Screenshots for the PR go to SHOTS when set. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
const CLIENT = "practice.manager@um-health.test";

// Desktop only: it adds and deletes Clients, which would race a parallel phone run. The client's
// phone view is checked by resizing below.
test("a client login sees only its own client's metrics", async ({ page }) => {
  await signIn(page, ADMIN);
  try {
    await page.goto("/clients#setup");
    await page.getByRole("button", { name: "Add client" }).click();
    await page.getByLabel("Client name").fill("University of Miami");
    await page.getByRole("checkbox", { name: "North Clinic", exact: true }).check();
    await page.getByRole("checkbox", { name: "North", exact: true }).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("heading", { name: "University of Miami" })).toBeVisible();

    // Give someone at the client a login.
    await page.getByRole("button", { name: "Add login" }).click();
    await page.getByLabel("Name", { exact: true }).fill("Pat Practice");
    await page.getByLabel("Work email").fill(CLIENT);
    await page.getByLabel("Work email").press("Enter");
    await expect(page.getByText("Pat Practice", { exact: true })).toBeVisible();
    await expect(page.getByText("Not signed in yet")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "clients-logins");

    // Managers preview what the client sees.
    await page.getByRole("link", { name: "Client dashboard" }).click();
    await expect(page.getByRole("heading", { name: "University of Miami dashboard" })).toBeVisible();
    await expect(page.getByTestId("client-tiles")).toBeVisible();
    await expectAccessible(page);

    // The client signs in: one page, their client's metrics, no scribe names, nothing else.
    await page.context().clearCookies();
    await signIn(page, CLIENT);
    // First visit: the welcome (docs/adr/0046).
    await page.getByRole("dialog", { name: "Welcome to Roster" }).getByRole("button", { name: "Show me the dashboard" }).click();
    await expect(page.getByRole("heading", { name: "Scribe support for University of Miami" })).toBeVisible();
    await expect(page.getByTestId("client-tiles").getByText("Scribe hours", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Providers who rely on scribes most" })).toBeVisible();
    await expect(page.getByText("Sam Rivera")).toBeHidden();
    await expectAccessible(page);
    await shot(page, "client-dashboard");
    await page.setViewportSize({ width: 412, height: 915 });
    await expect(page.getByTestId("client-tiles")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "client-dashboard-phone");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/calendar");
    await expect(page.getByRole("heading", { name: "Scribe support for University of Miami" })).toBeVisible();
    expect(await page.evaluate(async () => (await fetch("/api/shifts")).status)).toBe(403);
    expect(await page.evaluate(async () => (await fetch("/api/portal/pickups")).status)).toBe(403);
  } finally {
    // Leave no client behind: later specs expect everyone to see everything.
    await page.context().clearCookies();
    await signIn(page, ADMIN);
    const ids = await page.evaluate(async () => ((await (await fetch("/api/client-reports/clients")).json()) as { id: string }[]).map((c) => c.id));
    for (const id of ids) await page.evaluate(async (i) => (await fetch(`/api/client-reports/clients/${i}`, { method: "DELETE" })).status, id);
  }
});
