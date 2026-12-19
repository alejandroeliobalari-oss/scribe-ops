import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CHIEF, SCRIBE, expectAccessible, signIn } from "./helpers";

/** Clients and the client wall (docs/adr/0035). Screenshots for the PR go to SHOTS when set. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
const switchTo = async (page: Page, email: string) => {
  await page.context().clearCookies();
  await signIn(page, email);
};

async function addClient(page: Page, name: string, sites: string[], divisions: string[]) {
  await page.getByRole("button", { name: "Add client" }).click();
  await page.getByLabel("Client name").fill(name);
  for (const s of sites) await page.getByRole("checkbox", { name: s, exact: true }).check();
  for (const d of divisions) await page.getByRole("checkbox", { name: d, exact: true }).check();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

test("clients wall scribes off from each other and give each client a home chat", async ({ page }) => {
  await signIn(page, ADMIN);
  try {
    await page.goto("/clients#setup");
    await expect(page.getByText("No clients yet")).toBeVisible();
    await addClient(page, "University of Miami", ["North Clinic", "Central Hospital ED"], ["North"]);
    await addClient(page, "Jackson Health", ["East Urgent Care"], ["South"]);
    await expect(page.getByText("2 sites · 1 division")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "clients-page");

    // Sam (North) is in University of Miami: its home chat sits under Announcements, and the Main chat is gone.
    await switchTo(page, SCRIBE);
    await page.goto("/chat");
    await expect(page.getByRole("link", { name: /University of Miami/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Announcements/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Jackson Health/ })).toBeHidden();
    await expect(page.getByRole("link", { name: /Main chat/ })).toBeHidden();
    await expectAccessible(page);
    await shot(page, "portal-chat-client");

    // The North Chief Scribe sees North's scribes, and Alex who covers a North provider.
    await switchTo(page, CHIEF);
    await page.goto("/scribes");
    await expect(page.getByRole("row", { name: /Sam Rivera/ })).toBeVisible();
    await expect(page.getByRole("row", { name: /Alex Chen/ })).toBeVisible();
    await expect(page.getByRole("row", { name: /Drew Nguyen/ })).toBeHidden();
    await shot(page, "chief-scribes");
  } finally {
    // Leave no client behind: later specs expect everyone to see everything.
    await switchTo(page, ADMIN);
    const ids = await page.evaluate(async () => ((await (await fetch("/api/client-reports/clients")).json()) as { id: string }[]).map((c) => c.id));
    for (const id of ids) await page.evaluate(async (i) => (await fetch(`/api/client-reports/clients/${i}`, { method: "DELETE" })).status, id);
  }
});
