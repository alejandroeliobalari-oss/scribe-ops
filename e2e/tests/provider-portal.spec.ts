import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** The provider portal (docs/adr/0051). Screenshots for the PR go to SHOTS when set. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
const MA = "mia.assistant@clinic.test";

// Desktop only: it adds and removes a login, which would race a parallel phone run. The phone
// view is checked by resizing below.
test("a provider's team sees their schedule and scribes and sends requests", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  test.setTimeout(120_000);
  await signIn(page, ADMIN);
  try {
    // A senior role invites someone on Dr. Lin's team.
    await page.goto("/providers?id=prv_1");
    const portal = page.locator("#portal");
    await expect(portal.getByText("Provider portal", { exact: true })).toBeVisible();
    await portal.getByRole("button", { name: "Invite" }).click();
    await portal.getByLabel("Name", { exact: true }).fill("Mia Assistant");
    await portal.getByLabel("Work email").fill(MA);
    await portal.getByRole("button", { name: "Send invite" }).click();
    await expect(portal.getByText("Mia Assistant", { exact: true })).toBeVisible();
    await expectAccessible(page);

    // The sign-in page offers an email link to providers.
    await page.context().clearCookies();
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Provider or clinic team?" })).toBeVisible();
    await page.getByPlaceholder("Work email").fill(MA);
    await page.getByRole("button", { name: "Email me a sign-in link" }).click();
    await expect(page.getByText("a sign-in link is on its way")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "provider-sign-in");

    // Mia signs in (the dev login stands in for the email link here).
    await signIn(page, MA);
    await expect(page).toHaveURL(/\/provider/);
    await expect(page.getByRole("heading", { name: "My schedule" })).toBeVisible();
    await expect(page.getByTestId("provider-schedule")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "provider-schedule");

    await page.getByRole("tab", { name: "My scribes" }).click();
    await expect(page.getByRole("heading", { name: "My scribes" })).toBeVisible();
    await expectAccessible(page);
    await shot(page, "provider-scribes");

    await page.getByRole("tab", { name: /Requests/ }).click();
    await page.getByRole("button", { name: "New request" }).click();
    await page.getByLabel("What do you need?").selectOption("training");
    await page.getByLabel("Details").fill("Please review my new HPI template with the scribe.");
    await page.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByText("Training or template help", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Received").first()).toBeVisible();
    await expectAccessible(page);
    await shot(page, "provider-requests");

    await page.getByRole("tab", { name: "Feedback" }).click();
    await expect(page.getByRole("heading", { name: "Feedback" })).toBeVisible();
    await expectAccessible(page);
    await shot(page, "provider-feedback");

    await page.setViewportSize({ width: 412, height: 915 });
    await page.getByRole("tab", { name: "My schedule" }).click();
    await expect(page.getByTestId("provider-schedule")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "provider-schedule-phone");
    await page.setViewportSize({ width: 1280, height: 900 });

    // Nothing else is reachable.
    expect(await page.evaluate(async () => (await fetch("/api/shifts")).status)).toBe(403);
    expect(await page.evaluate(async () => (await fetch("/api/tasks")).status)).toBe(403);
    await page.goto("/calendar");
    await expect(page).toHaveURL(/\/provider/);

    // The Chief side: answer it on the provider's page.
    await page.context().clearCookies();
    await signIn(page, ADMIN);
    await page.goto("/providers?id=prv_1");
    // .first(): a retry finds the request the first attempt sent too.
    await expect(portal.getByText("Training or template help").first()).toBeVisible();
    await portal.getByRole("button", { name: "Answer" }).first().click();
    await portal.getByLabel("Reply they see").fill("Booked a 15-minute review for Thursday.");
    await portal.getByRole("button", { name: "Save and email them" }).click();
    await expect(portal.getByText("Booked a 15-minute review for Thursday.").first()).toBeVisible();
    // Wait for the toast so its fade-in has started before the accessibility check waits it out.
    await expect(page.getByText("Saved. They'll get an email.")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "provider-portal-admin");
  } finally {
    await page.context().clearCookies();
    await signIn(page, ADMIN);
    const logins = await page.evaluate(async () => (await (await fetch("/api/provider-portal/providers/prv_1/logins")).json()) as { userId: string }[]);
    for (const l of logins) await page.evaluate(async (id) => (await fetch(`/api/provider-portal/providers/prv_1/logins/${id}`, { method: "DELETE" })).status, l.userId);
  }
});
