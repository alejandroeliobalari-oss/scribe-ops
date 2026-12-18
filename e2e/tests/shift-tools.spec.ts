import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/**
 * Round-two open shifts and coverage (docs/adr/0026): follow, partial pickups, alerts, home ZIP,
 * running late, why it's open, and a same-day Site Emergency.
 */

/** Waits for open/close and colour animations, so the contrast check sees final colours. */
const settle = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))));

/** Screenshots for the PR go here when SHOTS is set. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

type NewShift = { providerId: string; siteId: string; scribeId: string | null; startsAt: string; endsAt: string };

/** Adds shifts as the admin from a desktop window, so phone runs start signed out. */
async function addShifts(browser: Browser, shifts: NewShift[]) {
  const ctx = await browser.newContext({ baseURL: "http://localhost:5174", viewport: { width: 1280, height: 800 } });
  const admin = await ctx.newPage();
  await signIn(admin, ADMIN);
  for (const body of shifts) {
    const status = await admin.evaluate(
      async (b) => (await fetch("/api/shifts", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).status,
      body,
    );
    expect(status).toBe(201);
  }
  await ctx.close();
}

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
/**
 * Up to half an hour ago, but never before midnight in New York: the shift has to fall on the
 * Site's "today" (the emergency test below closes the Site for today), whenever the suite runs.
 */
function startedRecently(): string {
  const [h, m] = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hourCycle: "h23" })
    .formatToParts(new Date())
    .filter((p) => p.type === "hour" || p.type === "minute")
    .map((p) => Number(p.value));
  const sinceMidnight = ((h! % 24) * 60 + m!) * 60_000;
  return new Date(Date.now() - Math.min(30 * 60_000, Math.max(0, sinceMidnight - 60_000))).toISOString();
}
function dayAt(days: number, hourUtc: number) {
  const d = new Date(Date.now() + days * 86_400_000);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
}
/** "13:00" plus 3 hours, as the time field wants it. */
const plus3h = (hhmm: string) => `${String((Number(hhmm.slice(0, 2)) + 3) % 24).padStart(2, "0")}:${hhmm.slice(3, 5)}`;

// Both projects share one database, so each uses its own scribe, provider and day.
const PEOPLE = {
  desktop: { email: "quinn.foster@scribeamerica.com", scribeId: "scr_6", first: "Quinn", siteId: "site_east", provider: "prv_4", providerName: "Dr. Riley Okafor", day: 22 },
  phone: { email: "alex.chen@scribeamerica.com", scribeId: "scr_4", first: "Alex", siteId: "site_north", provider: "prv_5", providerName: "Dr. Morgan Reyes", day: 23 },
} as const;

test("a scribe follows a provider, asks for part of a shift, and says they're running late @phone", async ({ page, browser }) => {
  const me = PEOPLE[test.info().project.name === "phone" ? "phone" : "desktop"];
  await addShifts(browser, [
    // An open shift to follow and take part of.
    { providerId: me.provider, siteId: me.siteId, scribeId: null, startsAt: dayAt(me.day, 13), endsAt: dayAt(me.day, 21) },
    // Their own shift that started half an hour ago, to say they're running late.
    { providerId: me.provider, siteId: me.siteId, scribeId: me.scribeId, startsAt: startedRecently(), endsAt: hoursFromNow(3) },
  ]);

  await signIn(page, me.email);

  // Running late, from today's shift on the schedule.
  await page.getByRole("button", { name: "Running late" }).first().click();
  const late = page.getByRole("dialog");
  await late.getByRole("radio", { name: /^15/ }).click();
  // Stop hovering the pressed button and let its colour settle before the contrast check.
  await page.mouse.move(0, 0);
  await settle(page);
  await expectAccessible(page);
  await shot(page, "ws2-running-late");
  await late.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Your chief scribe knows. Drive safely.")).toBeVisible();

  // Follow the provider and ask for three hours of their open shift.
  await page.getByRole("link", { name: /pick up/i }).first().click();
  const row = page.locator("div").filter({ hasText: me.providerName }).filter({ has: page.getByRole("button", { name: /take part/i }) }).last();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: `Follow ${me.providerName}` }).click();
  await expect(row.getByText("Following").first()).toBeVisible();
  await row.getByRole("button", { name: /take part/i }).click();
  const part = page.getByRole("dialog");
  const from = await part.getByLabel("From").inputValue();
  await part.getByLabel("To").fill(plus3h(from));
  await settle(page);
  await expectAccessible(page);
  await shot(page, "ws2-partial-pickup");
  await part.getByRole("button", { name: "Ask for these hours" }).click();
  await expect(page.getByText(/If your Chief Scribe approves, that part is yours/)).toBeVisible();
  await expect(page.getByText("Requested").first()).toBeVisible();
  await shot(page, "ws2-pickup-following");

  // Me: only hear about what I follow, and a home ZIP for same-day suggestions.
  await page.getByRole("link", { name: /^me$/i }).first().click();
  await page.getByLabel("Open shift alerts").selectOption("followed");
  await expect(page.getByRole("list", { name: "Following" }).getByText(me.providerName)).toBeVisible();
  await page.getByLabel("Home ZIP code (optional)").fill("10001");
  await page.getByLabel("Home ZIP code (optional)").locator("xpath=..").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  // Check from the top: scrolled, the sticky tabs and the toasts cover other controls.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByRole("status").filter({ hasText: "Saved." })).toHaveCount(0, { timeout: 10_000 }).catch(() => undefined);
  await settle(page);
  await expectAccessible(page);
  await shot(page, "ws2-me-alerts");
});

test("a manager sees why a shift is open and approves part of it", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.getByRole("link", { name: "Open Shifts" }).first().click();
  const card = page.locator("div").filter({ hasText: "Dr. Riley Okafor" }).filter({ has: page.getByRole("button", { name: "Approve part" }) }).last();
  await expect(card).toBeVisible();
  await expect(card.getByText(/Part: /)).toBeVisible();
  await card.getByLabel(/^Why Dr\. Riley Okafor's shift is open$/).first().selectOption("other");
  await expect(page.getByText("Reason saved")).toBeVisible();
  await settle(page);
  await expectAccessible(page);
  await shot(page, "ws2-open-shifts-part");
  await card.getByRole("button", { name: "Approve part" }).click();
  // The rest of the shift stays open, so the provider is still listed.
  await expect(page.getByRole("button", { name: "Approve part" })).toHaveCount(0);
  await expect(page.getByText("Dr. Riley Okafor").first()).toBeVisible();
});

test("a manager closes a site for today and the scribe reads it", async ({ page, browser }) => {
  await signIn(page, ADMIN);
  await page.getByRole("link", { name: "Coverage" }).first().click();
  await page.getByRole("button", { name: "Site emergency" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Site", { exact: true }).selectOption("site_east");
  await dialog.getByLabel("Message", { exact: true }).fill("Power outage, the clinic is closed today. Please don't come in.");
  // Round 3 CVG4: a preview of who is told comes before anything is sent.
  await dialog.getByRole("button", { name: "Preview" }).click();
  await expect(dialog.getByText("Who is told")).toBeVisible();
  await settle(page);
  await expectAccessible(page);
  await shot(page, "ws2-site-emergency-dialog");
  await dialog.getByRole("button", { name: "Close site and send" }).click();
  await expect(page.getByText(/Closed for today\./)).toBeVisible();
  const list = page.getByRole("region", { name: "Site emergencies" });
  await expect(list.getByText("East Urgent Care")).toBeVisible();

  // Quinn has a shift there today (first test): they see a banner on a phone and confirm.
  const phone = await browser.newContext({ baseURL: "http://localhost:5174", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const scribe = await phone.newPage();
  await signIn(scribe, PEOPLE.desktop.email);
  const banner = scribe.getByRole("alert").filter({ hasText: "East Urgent Care" });
  await expect(banner).toBeVisible();
  await expectAccessible(scribe);
  if (process.env.SHOTS) await scribe.screenshot({ path: `${process.env.SHOTS}/ws2-emergency-banner-phone.png`, fullPage: true });
  await banner.getByRole("button", { name: "Mark as read" }).click();
  await expect(banner).toBeHidden();
  await phone.close();

  await page.reload();
  await expect(page.getByRole("region", { name: "Site emergencies" }).getByText("Scribes 1/1 read")).toBeVisible();
  await shot(page, "ws2-site-emergency-read");
});

test("an old emergency link for providers says it no longer works", async ({ page }) => {
  await page.goto("/emergency/not-a-real-token-1234567890");
  await expect(page.getByRole("heading", { name: "This link doesn't work anymore" })).toBeVisible();
  await settle(page);
  await expectAccessible(page);
});
