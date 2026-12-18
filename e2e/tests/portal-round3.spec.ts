/**
 * UI round 3, W9: the scribe portal and public pages. Five tabs with readable labels, the account
 * menu, the schedule's saved copy offline, the pay calendar on a phone, the time card's landmarks,
 * and what the sign-in, booking and provider pages say.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { SCRIBE, expectAccessible, signIn } from "./helpers";

test("the portal has five labelled tabs and an account menu @phone", async ({ page }) => {
  await signIn(page, SCRIBE);
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveCount(5);
  await expect(nav.getByRole("link")).toHaveText(["Schedule", "Pick up", "Chat", "Requests", "Me"].map((x) => new RegExp(x)));
  const sizes = await nav.getByRole("link").evaluateAll((links) => links.map((l) => parseFloat(getComputedStyle(l).fontSize)));
  for (const px of sizes) expect(px).toBeGreaterThanOrEqual(12);
  // The next shift leads the schedule.
  await expect(page.getByRole("heading", { name: "Next shift" })).toBeVisible();
  await expectAccessible(page);

  // Sign out and feedback sit in the account menu, not as bare icons.
  await page.getByRole("button", { name: /^Sam/ }).click();
  await expect(page.getByRole("menuitem", { name: "Sign out" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Send feedback" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Me is in groups with a jump list, and has no language picker.
  await nav.getByRole("link", { name: "Me" }).click();
  await expect(page.getByRole("navigation", { name: "Sections on this page" })).toBeVisible();
  await expect(page.getByText("Language", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "When I'd like to work" })).toBeVisible();
});

test("the schedule shows the saved copy with no signal @phone", async ({ page, context }) => {
  await signIn(page, SCRIBE);
  await expect(page.getByRole("heading", { name: "Today" }).or(page.getByRole("heading", { name: "Tomorrow" })).first()).toBeVisible();
  await context.setOffline(true);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Pick up" }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Schedule" }).click();
  await expect(page.getByText(/^Saved copy from/)).toBeVisible();
  await context.setOffline(false);
});

test("the pay calendar fits a phone and the time card has clean landmarks @phone", async ({ page }) => {
  await signIn(page, SCRIBE);
  await page.goto("/time-card");
  await expect(page.getByRole("heading", { name: "Pay calendar" })).toBeVisible();
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
  const landmarks = await new AxeBuilder({ page }).withRules(["landmark-unique", "landmark-no-duplicate-main", "landmark-complementary-is-top-level", "region"]).analyze();
  expect(landmarks.violations.map((v) => v.id)).toEqual([]);
});

test("sign-in says which account was tried and why someone was signed out @phone", async ({ page }) => {
  await page.goto("/login?error=not_invited&tried=sam.personal%40gmail.com");
  await expect(page.getByText("sam.personal@gmail.com").first()).toBeVisible();
  await expect(page.getByText(/Ask your Chief Scribe to invite/)).toBeVisible();
  await expectAccessible(page);
  await page.goto("/login?error=idle&minutes=30");
  await expect(page.getByText("Signed out after 30 minutes idle.", { exact: false })).toBeVisible();
});

test("the booking and provider pages lead with what matters @phone", async ({ page }) => {
  const later = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
  await page.route("**/api/booking/public/**", (r) =>
    r.fulfill({
      json: { firstName: "Jordan", status: "booked", timezone: "America/New_York", meetingMinutes: 30, startsAt: later(26), meetLink: "https://meet.google.com/abc-defg-hij", slots: [], calendarConnected: true, hostName: "Ale Balari" },
    }),
  );
  await page.goto("/book/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  await expect(page.getByText("You're booked")).toBeVisible();
  await expect(page.getByText("Ale Balari").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Add to Google Calendar" })).toBeVisible();
  await expectAccessible(page);

  await page.route("**/api/public/ratings/**", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/public/provider/**", (r) =>
    r.fulfill({
      json: {
        providerName: "Dr. Lin",
        orgName: "ScribeAmerica",
        shifts: [{ startsAt: later(0.05), endsAt: later(6), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, siteName: "Central Clinic", scribeName: "Sam Rivera" }],
      },
    }),
  );
  await page.goto("/p/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  await expect(page.getByText(/^Your scribe today: Sam Rivera/)).toBeVisible();
  await expectAccessible(page);
});
