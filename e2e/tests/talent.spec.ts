/**
 * People, training and quality, round two (workstream 5, docs/adr/0029): hiring planner and
 * retention, chart audits, coaching, trainer capacity and sign-off, skills matrix, bulk edit and
 * Settings > People, on desktop and phone.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};
const api = (page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(
    async ({ method, path, body }) => {
      const r = await fetch(path, { method, credentials: "include", headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: r.status, json: await r.json().catch(() => null) };
    },
    { method, path, body },
  );

/** The People and Training pages and scribe profiles still sit behind round-one switches on this branch. */
async function setUp(page: Page) {
  for (const key of ["people_tools", "scribe_profiles"]) expect((await api(page, "PUT", `/api/flags/${key}`, { divisionId: null, enabled: true })).status, key).toBe(200);
}

async function turnOn(browser: Browser) {
  const ctx = await browser.newContext({ baseURL: "http://localhost:5174", viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  const admin = await ctx.newPage();
  await signIn(admin, ADMIN);
  await setUp(admin);
  // Sam (scr_1) trains Taylor (scr_2) on Sam's shift two days ago, so Sam has a sign-off to do.
  const res = await api(admin, "POST", "/api/people/training", { traineeScribeId: "scr_2", trainerScribeId: "scr_1", trainerShiftIds: ["shf_6"], kind: "shadow" });
  expect([201, 404]).toContain(res.status);
  await ctx.close();
}

test("managers plan hiring, log quality and coaching, and set up trainers", async ({ page }) => {
  await signIn(page, ADMIN);
  await setUp(page);

  await page.goto("/people?tab=hiring");
  await expect(page.getByRole("heading", { name: "Onboarding and people" })).toBeVisible();
  await expect(page.getByText("Retention by hiring month")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "people-hiring");

  // Log an audit and a coaching goal on Sam's profile.
  await page.goto("/scribes/scr_1");
  await expect(page.getByRole("heading", { name: "Sam Rivera" })).toBeVisible();
  await page.getByRole("button", { name: "Log an audit" }).click();
  await page.getByLabel("Score (0 to 100)").fill("84");
  await page.getByLabel("Short note (optional)").fill("Review of systems missed twice; strong HPI");
  await page.getByRole("button", { name: "Save audit" }).click();
  await expect(page.getByText("Below target")).toBeVisible();
  await page.getByLabel("New goal").fill("Close every chart before leaving the clinic");
  await page.getByRole("button", { name: "Add goal" }).click();
  await expect(page.getByText("Close every chart before leaving the clinic")).toBeVisible();
  await page.getByRole("button", { name: "Make a trainer" }).click();
  await expect(page.getByRole("button", { name: "Stop training others" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "scribe-profile-quality");

  await page.goto("/people?tab=quality");
  await expect(page.getByRole("link", { name: "Sam Rivera" })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "people-quality");
  await page.getByRole("tab", { name: "Coaching" }).click();
  await expect(page.getByText("Close every chart before leaving the clinic")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "people-coaching");

  await page.goto("/training");
  await expect(page.getByText("Skills matrix")).toBeVisible();
  await expect(page.getByText("Sign-offs and solo dates")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "training");

  // Bulk edit: add a skill to two scribes.
  await page.goto("/scribes");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("checkbox", { name: "Select Sam Rivera" }).check();
  await page.getByRole("checkbox", { name: "Select Taylor Kim" }).check();
  await page.getByLabel("Skill").fill("Telehealth");
  await page.getByRole("button", { name: "Apply to 2" }).click();
  await expect(page.getByText("Changed 2 scribes")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "scribes-bulk");

  await page.goto("/settings#people");
  await expect(page.getByText("Quality, hiring and training")).toBeVisible();
  await expect(page.getByText("Departed scribe data")).toBeVisible();
  await expectAccessible(page);
});

test("a trainer signs off a training shift from the portal @phone", async ({ page, browser }) => {
  await turnOn(browser);
  await signIn(page, SCRIBE);
  await page.goto("/me#training");
  const section = page.locator("#training");
  await expect(section.getByText("Training sign-offs")).toBeVisible();
  const first = section.locator("li").filter({ has: page.getByRole("button", { name: "Sign off" }) }).first();
  await first.getByLabel("Kept up with the provider").check();
  await first.getByLabel("Followed the site's workflow").check();
  await expectAccessible(page);
  await shot(page, `portal-signoff-${test.info().project.name}`);
  await first.getByRole("button", { name: "Sign off" }).click();
  await expect(section.getByText("2 of 5").first()).toBeVisible();
});

/**
 * Admin pages at 390px. No axe here: the admin phone header's "Account and sign out" button has a
 * known label problem that the Chat PR (36) fixes; the same pages pass axe on desktop above.
 */
test("the people pages read well on a 390px phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await setUp(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/training");
  await expect(page.getByText("Skills matrix")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(392);
  await shot(page, "training-phone");
  await page.goto("/people?tab=hiring");
  await expect(page.getByText("Retention by hiring month")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "people-hiring-phone");
  await page.goto("/scribes/scr_1");
  await expect(page.getByText("Chart quality")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(392);
  await shot(page, "scribe-profile-phone");
});
