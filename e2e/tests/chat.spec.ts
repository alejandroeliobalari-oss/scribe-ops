import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

/** Screenshots for the PR go here when SHOTS is set (docs/adr/0024). */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

/**
 * Turns chat on and adds an open shift to share, from a desktop window, so phone runs start
 * signed out. Each project gets its own provider's shift: other specs pick up the seeded ones.
 */
async function turnOn(browser: Browser, providerId: string, days: number) {
  const ctx = await browser.newContext({ baseURL: "http://localhost:5174", viewport: { width: 1280, height: 800 } });
  const admin = await ctx.newPage();
  await signIn(admin, ADMIN);
  const start = new Date(Date.now() + days * 86_400_000);
  start.setUTCHours(23, 0, 0, 0);
  const shift = {
    providerId,
    siteId: "site_central",
    scribeId: null,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 4 * 3_600_000).toISOString(),
    incentiveCents: 2500,
  };
  const made = await admin.evaluate(
    async (body) => (await fetch("/api/shifts", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status,
    shift,
  );
  expect(made).toBe(201);
  await ctx.close();
}

/** Sends a message in the open conversation and waits until it shows. */
async function send(page: Page, text: string) {
  await page.getByLabel("Message", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
  await expect(page.locator("section").getByText(text).last()).toBeVisible();
}

const switchTo = async (page: Page, email: string) => {
  await page.context().clearCookies();
  await signIn(page, email);
};

test("managers post and share shifts, scribes chat and pick up from a card @phone", async ({ page, browser }) => {
  // Both projects share one database: each makes its own channel and shift.
  const phone = test.info().project.name === "phone";
  const channel = phone ? "Tech support" : "Tech help";
  const provider = phone ? { id: "prv_3", name: /Dr\. Casey Moreno/ } : { id: "prv_5", name: /Dr\. Morgan Reyes/ };
  await turnOn(browser, provider.id, phone ? 26 : 25);

  // A manager makes a Tech support channel, posts an announcement and shares an open shift in the Main chat.
  await signIn(page, ADMIN);
  await page.goto("/chat");
  await expect(page.getByRole("heading", { name: "Chat" })).toBeVisible();
  await page.getByRole("button", { name: "Channel" }).click();
  await page.getByLabel("Name").fill(channel);
  await page.getByLabel("What it's for (optional)").fill("Epic, logins and devices");
  await page.getByRole("button", { name: "Add channel" }).click();
  await expect(page.getByRole("heading", { name: channel })).toBeVisible();
  await send(page, "If Epic logs you out, clear the cache and sign in again.");
  // Pin: under ⋯ in the hover toolbar on a computer, in the ⋯ menu on a phone (docs/adr/0063).
  const tip = page.getByRole("main").locator("[id^=msg-]", { hasText: "clear the cache" }).last();
  if (phone) await tip.getByRole("button", { name: "Message options" }).click();
  else {
    await tip.hover();
    await tip.getByRole("button", { name: "More actions" }).click();
  }
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
  await expect(page.getByRole("button", { name: "1 pinned message" })).toBeVisible();

  await page.goto("/chat");
  await page.getByRole("main").getByRole("link", { name: /Announcements/ }).click();
  await send(page, "Holiday party Friday at 6 pm in the North Clinic break room.");

  await page.goto("/chat");
  await page.getByRole("main").getByRole("link", { name: /Main chat/ }).click();
  await page.getByLabel("Message", { exact: true }).fill("Bonus on this one, anyone?");
  await page.getByRole("button", { name: "Share a shift" }).click();
  await page.getByRole("dialog").getByRole("button", { name: provider.name }).click();
  await expect(page.locator("section").getByText("Bonus on this one, anyone?").last()).toBeVisible();
  await expect(page.locator("section").getByText("Open shift", { exact: true }).last()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "admin-main-chat");

  // Patient information never goes out.
  await page.getByLabel("Message", { exact: true }).fill("Pt John Smith DOB 01/02/1960 MRN 1234567");
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await page.getByLabel("Message", { exact: true }).fill("");

  // The scribe sees it in the portal's Chat tab and picks the shift up from the card.
  await switchTo(page, SCRIBE);
  await page.getByRole("link", { name: /Chat/ }).first().click();
  await expect(page.getByRole("link", { name: /Announcements/ })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(`^${channel}`) })).toBeVisible();
  await expect(page.getByRole("link", { name: /^North/ })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "portal-chat-list");

  await page.getByRole("link", { name: /Main chat/ }).click();
  await expect(page.locator("section").getByText("Bonus on this one, anyone?").last()).toBeVisible();
  await page.getByRole("button", { name: "Request shift" }).last().click();
  await expect(page.getByText("Requested", { exact: true }).last()).toBeVisible();
  await send(page, "Requested it, thanks!");
  await expectAccessible(page);
  await shot(page, "portal-main-chat");

  await page.getByRole("link", { name: "Back to chat" }).click();
  await page.getByRole("link", { name: /Announcements/ }).click();
  await expect(page.getByText("Only managers post here.")).toBeVisible();
  await shot(page, "portal-announcements");

  await page.getByRole("link", { name: "Back to chat" }).click();
  await page.getByRole("link", { name: new RegExp(`^${channel}`) }).click();
  await page.getByRole("button", { name: "1 pinned message" }).click();
  await expect(page.getByRole("dialog").getByText("clear the cache")).toBeVisible();
  await shot(page, "portal-pinned");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().click();

  // A direct message to their chief scribe.
  await page.getByRole("link", { name: "Back to chat" }).click();
  await page.getByRole("button", { name: "New message" }).click();
  await page.getByLabel("Search by name").fill("Demo Chief");
  await page.getByRole("dialog").getByRole("button", { name: /Demo Chief Scribe/ }).click();
  await send(page, "Running 10 minutes late tomorrow, traffic on I-95.");
  await shot(page, "portal-direct");

  // Put the shift back for the next run.
  await page.getByRole("link", { name: "Back to chat" }).click();
  await page.getByRole("link", { name: /Main chat/ }).click();
  await page.getByRole("button", { name: "Withdraw" }).last().click();
  await expect(page.getByRole("button", { name: "Request shift" }).last()).toBeVisible();
});
