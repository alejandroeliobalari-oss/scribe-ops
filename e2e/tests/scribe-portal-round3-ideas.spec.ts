/**
 * Scribe portal, ideas round three (workstream 8, docs/adr/0049): For you on Pick up (SCR1),
 * I want more hours (SCR2), end-of-shift check-out (SCR3), directions on shift cards (SCR4) and
 * shout-outs (SCR5); then the managers' side (Coverage, Reports, the Scribe profile).
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};
const DREW = "drew.nguyen@scribeamerica.com";

test("a scribe orders pick up For you, asks for more hours and gets directions @phone", async ({ page, browser }) => {
  // Two open shifts of its own: the order buttons only show when there is more than one to order.
  const ctx = await browser.newContext();
  const admin = await ctx.newPage();
  await signIn(admin, ADMIN);
  const hour = test.info().project.name === "phone" ? 18 : 13;
  const made = await admin.evaluate(async (h) => {
    const out: number[] = [];
    for (const days of [9, 10]) {
      const start = new Date(Date.now() + days * 86_400_000);
      start.setUTCHours(h, 0, 0, 0);
      const body = { providerId: "prv_2", siteId: "site_central", scribeId: null, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 4 * 3_600_000).toISOString() };
      out.push((await fetch("/api/shifts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status);
    }
    return out;
  }, hour);
  expect(made).toEqual([201, 201]);
  await ctx.close();

  await signIn(page, SCRIBE);
  // SCR4: Directions, parking and badge notes on a shift at North Clinic.
  await expect(page.getByRole("link", { name: "Directions" }).first()).toHaveAttribute("href", /google\.com\/maps\/dir\/\?api=1&destination=100%20N%20Main/);
  await expect(page.getByText("Garage B, levels 3 and 4").first()).toBeVisible();
  await expect(page.getByText("Pick up a visitor badge at security").first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "schedule-directions");

  // SCR1: For you is the default order.
  await page.goto("/open-shifts");
  const order = page.getByRole("group", { name: "Order shifts" });
  await expect(order.getByRole("button", { name: "For you" })).toHaveAttribute("aria-pressed", "true");
  await order.getByRole("button", { name: "Soonest" }).click();
  await expect(order.getByRole("button", { name: "Soonest" })).toHaveAttribute("aria-pressed", "true");
  await order.getByRole("button", { name: "For you" }).click();
  await expectAccessible(page);
  await shot(page, "pickup-for-you");

  // SCR2: I want more hours, under Me.
  await page.getByRole("link", { name: "Me", exact: true }).click();
  const more = page.getByRole("switch", { name: "I want more hours" });
  await more.scrollIntoViewIfNeeded();
  // It reads as off until the saved answer has loaded, and is disabled until then.
  await expect(more).toBeEnabled();
  if ((await more.getAttribute("aria-checked")) === "true") {
    await more.click();
    await expect(more).toHaveAttribute("aria-checked", "false");
  }
  await page.getByLabel("Extra hours a week, at most").fill("8");
  await more.click();
  await expect(more).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText("Your chiefs now see you first when they fill shifts.")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectAccessible(page);
  await shot(page, "me-more-hours");
});

test("a scribe checks out of a shift and thanks a colleague @phone", async ({ page }) => {
  await signIn(page, DREW);
  // SCR3: the newest finished shift waits for a check-out (the seed has one for each run).
  const card = page.getByRole("region", { name: "How did your shift go?" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "EHR was down" }).click();
  await card.getByLabel(/Anything to add/).fill("Epic was down until 10.");
  await page.mouse.move(0, 0);
  await expectAccessible(page);
  await shot(page, "check-out");
  await card.getByRole("button", { name: "Send to my chief" }).click();
  await expect(page.getByText("Sent to your chief. Thanks for telling us.")).toBeVisible();

  // SCR5: thank a colleague from the Scribes page.
  await page.goto("/scribes");
  await page.getByRole("button", { name: "Say thanks to Quinn Foster" }).click();
  const dialog = page.getByRole("dialog", { name: "Thank Quinn Foster" });
  await dialog.getByLabel("Your message").fill("Thanks for covering my Friday clinic!");
  await expectAccessible(page);
  await shot(page, "shout-out");
  await dialog.getByRole("button", { name: "Send thanks" }).click();
  await expect(page.getByText("Sent. Quinn Foster will see it on their profile.")).toBeVisible();
});

test("managers see more hours, check-out issues and thank-yous", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/coverage");
  await expect(page.getByRole("heading", { name: "Scribes who want more hours" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Sam Rivera" }).first()).toBeVisible();
  await expectAccessible(page);

  await page.goto("/reports?tab=check-outs");
  await expect(page.getByText("Epic was down until 10.").first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "reports-check-outs");

  await page.goto("/scribes/scr_6");
  const thanks = page.getByText("Thanks for covering my Friday clinic!").first();
  await expect(thanks).toBeVisible();
  await page.getByRole("button", { name: "Hide the thank-you from Drew Nguyen" }).first().click();
  await expect(page.getByText("Hidden. The scribe no longer sees it.")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "profile-thank-yous");
});
