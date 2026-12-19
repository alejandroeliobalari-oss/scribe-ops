import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/**
 * Client tools (ideas round three, workstream 5, docs/adr/0046): a client login's welcome, any
 * month as a PDF, next two weeks and requests; then the account manager answers the request and
 * sends the monthly email. Desktop only: it adds and deletes a Client, which would race a parallel
 * phone run; the phone layout is checked by resizing. Screenshots go to SHOTS when set.
 */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
const CLIENT = "office.lead@um-health.test";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

test("client login: welcome, month report, next two weeks, requests; account manager answers and emails", async ({ page }) => {
  test.setTimeout(150_000);
  await signIn(page, ADMIN);
  try {
    await page.goto("/clients#setup");
    await page.getByRole("button", { name: "Add client" }).click();
    await page.getByLabel("Client name").fill("University of Miami");
    await page.getByRole("checkbox", { name: "North Clinic", exact: true }).check();
    await page.getByRole("checkbox", { name: "North", exact: true }).check();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("heading", { name: "University of Miami" })).toBeVisible();
    await page.getByRole("button", { name: "Add login" }).click();
    await page.getByLabel("Name", { exact: true }).fill("Olive Office");
    await page.getByLabel("Work email").fill(CLIENT);
    await page.getByLabel("Work email").press("Enter");
    await expect(page.getByText("Olive Office", { exact: true })).toBeVisible();

    // ---- The client signs in: the welcome explains each number and offers the monthly email.
    await page.context().clearCookies();
    await signIn(page, CLIENT);
    const welcome = page.getByRole("dialog", { name: "Welcome to Roster" });
    await expect(welcome).toBeVisible();
    await expect(welcome.getByText("Gaps filled")).toBeVisible();
    await expect(welcome.getByRole("checkbox", { name: /Email me a summary each month/ })).toBeChecked();
    await expectAccessible(page);
    await shot(page, "client-welcome-desktop");
    await welcome.getByRole("button", { name: "Show me the dashboard" }).click();
    await expect(welcome).toBeHidden();
    await expect(page.getByRole("heading", { name: "Scribe support for University of Miami" })).toBeVisible();

    // "What does this mean?" under each number.
    await page.getByRole("button", { name: "What does this mean? Coverage", exact: true }).click();
    const guide = page.getByRole("dialog", { name: "What the numbers mean" });
    await expect(guide).toBeVisible();
    await guide.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(guide).toBeHidden();

    // Any month, printed as a clean report.
    await page.getByLabel("Dates").selectOption("month");
    await expect(page.getByLabel("Month", { exact: true })).toBeVisible();
    await page.emulateMedia({ media: "print" });
    await expect(page.getByTestId("print-heading")).toBeVisible();
    await expect(page.getByTestId("print-heading")).toContainText("Scribe support report: University of Miami");
    await shot(page, "client-month-print");
    await page.emulateMedia({ media: "screen" });
    await expect(page.getByRole("switch", { name: "Monthly summary email" })).toHaveAttribute("aria-checked", "true");

    // Next two weeks: covered, being filled or closed per provider, no scribe names.
    await page.getByRole("tab", { name: "Next two weeks" }).click();
    await expect(page.getByRole("heading", { name: "Next two weeks" })).toBeVisible();
    await expect(page.getByTestId("client-upcoming")).not.toContainText("Sam Rivera");
    await expectAccessible(page);
    await shot(page, "client-next-two-weeks-desktop");
    await page.setViewportSize(PHONE);
    await expectAccessible(page);
    await shot(page, "client-next-two-weeks-phone");

    // Requests: ask for coverage for a new provider, and raise a concern.
    await page.getByRole("tab", { name: "Requests" }).click();
    await page.getByRole("button", { name: "Ask for coverage" }).click();
    await page.getByLabel("Provider's name").fill("Dr. Nadia New");
    await page.getByLabel("Specialty").fill("Neurology");
    await page.getByRole("button", { name: "Send request" }).click();
    const asks = page.getByRole("list", { name: "Your requests" });
    await expect(asks.getByText("New provider: Dr. Nadia New (Neurology)")).toBeVisible();
    await expect(asks.getByText("Received")).toBeVisible();
    await page.getByRole("button", { name: "Raise a concern" }).click();
    await page.getByLabel("What happened?").fill("Scribe started late twice last week");
    await page.getByRole("button", { name: "Send concern" }).click();
    await expect(page.getByRole("list", { name: "Your concerns" }).getByText("Scribe started late twice last week")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "client-requests-phone");
    await page.setViewportSize(DESKTOP);

    // ---- The account manager answers on the client's page.
    await page.context().clearCookies();
    await signIn(page, ADMIN);
    await page.goto("/clients");
    await page.getByRole("table", { name: "All clients" }).getByRole("link", { name: "University of Miami" }).click();
    await page.getByRole("tab", { name: "Requests" }).click();
    await expect(page.getByRole("heading", { name: "New provider: Dr. Nadia New (Neurology)" })).toBeVisible();
    await page.getByLabel("Status").selectOption("in_progress");
    await page.getByLabel("Note the client sees").fill("Interviewing two scribes this week.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved. The client sees it now.")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "client-page-requests-desktop");

    await page.getByRole("tab", { name: "Client voice" }).click();
    await expect(page.getByText("No answers yet")).toBeVisible();
    await expectAccessible(page);

    await page.getByRole("tab", { name: "Monthly email" }).click();
    await expect(page.getByText("Olive Office")).toBeVisible();
    await page.getByRole("button", { name: "Make draft" }).click();
    await expect(page.getByLabel("Subject")).toHaveValue(/University of Miami: your scribe summary for/);
    await expectAccessible(page);
    await shot(page, "client-page-monthly-email-desktop");
    await page.getByRole("button", { name: "Send to 1 person" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText(/Sent to 1\.|Ready in the email outbox for 1/)).toBeVisible();
    await expect(page.getByText("Sent", { exact: true }).first()).toBeVisible();
    await page.setViewportSize(PHONE);
    await expectAccessible(page);
    await shot(page, "client-page-monthly-email-phone");
    await page.setViewportSize(DESKTOP);

    // ---- The client sees the answer.
    await page.context().clearCookies();
    await signIn(page, CLIENT);
    await page.getByRole("tab", { name: /Requests/ }).click();
    await expect(page.getByText("Interviewing two scribes this week.")).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Welcome to Roster" })).toBeHidden();
  } finally {
    // Leave no client behind: later specs expect everyone to see everything.
    await page.emulateMedia({ media: "screen" });
    await page.setViewportSize(DESKTOP);
    await page.context().clearCookies();
    await signIn(page, ADMIN);
    const ids = await page.evaluate(async () => ((await (await fetch("/api/client-reports/clients")).json()) as { id: string }[]).map((c) => c.id));
    for (const id of ids) await page.evaluate(async (i) => (await fetch(`/api/client-reports/clients/${i}`, { method: "DELETE" })).status, id);
    // The coverage request made a Task for the account manager; remove it so later Task specs start clean.
    await page.evaluate(async () => {
      for (const status of ["open", "done", "dismissed"]) {
        const tasks = (await (await fetch(`/api/tasks?status=${status}`)).json()) as { id: string; title: string }[];
        for (const t of tasks.filter((x) => x.title.startsWith("University of Miami"))) await fetch(`/api/tasks/${t.id}`, { method: "DELETE" });
      }
    });
  }
});
