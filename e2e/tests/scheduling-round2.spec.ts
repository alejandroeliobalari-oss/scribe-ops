import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

/** Round two, workstream 1 (docs/adr/0025): pre-publish check, change-only notices, day notes, Planning, Year, remote shifts, shortcuts. */

const shot = async (page: Page, name: string) => {
  await page.waitForLoadState("networkidle");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

/** Runs fetch in the page (signed in) and returns status and body. */
async function call(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(
    async ({ method, path, body }) => {
      const r = await fetch(path, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text();
      return { status: r.status, json: text ? JSON.parse(text) : null };
    },
    { method, path, body },
  );
}

// Even when the publish test fails: with draft schedules left on, later flows' shifts would be hidden drafts.
test.afterEach(async ({ page }) => {
  expect((await call(page, "PUT", "/api/calendar/publishing", { enabled: false })).status).toBe(200);
});

const localDay = (page: Page, n: number) =>
  page.evaluate((n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return d.toLocaleDateString("en-CA");
  }, n);

test("Publishing runs a pre-publish check and tells the scribe only what changed", async ({ page, browser }) => {
  // Sam signs in first so the seed links Sam's account (notices go to signed-up scribes).
  const scribe = await (await browser.newContext()).newPage();
  await signIn(scribe, SCRIBE);
  await signIn(page, ADMIN);
  await page.goto("/");
  const today = await localDay(page, 0);
  const lookups = (await call(page, "GET", "/api/shifts/lookups")).json;
  const sam = lookups.scribes.find((s: { name: string }) => s.name.startsWith("Sam"));
  const provider = lookups.providers[0];
  const siteId = provider.siteIds[0] ?? lookups.sites[0].id;

  // Draft schedules on: everything after today is a draft.
  expect((await call(page, "PUT", "/api/calendar/publishing", { enabled: true, publishedThrough: today })).status).toBe(200);
  // Two drafts for Sam on the same morning: a double booking.
  const day = await localDay(page, 10);
  const at = (h: number) => new Date(`${day}T${String(h).padStart(2, "0")}:00:00`).toISOString();
  for (const [s, e] of [[8, 12], [10, 14]] as const) {
    const r = await call(page, "POST", "/api/shifts", { providerId: provider.id, siteId, scribeId: sam.id, startsAt: at(s), endsAt: at(e) });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
  }

  await page.goto("/");
  await page.getByRole("button", { name: "Publish…" }).click();
  const dialog = page.getByRole("dialog", { name: "Publish the schedule" });
  // The dialog suggests the end of this month, which can come before `day`.
  await dialog.getByLabel("Publish through").fill(day);
  await expect(dialog.getByRole("heading", { name: "Pre-publish check" })).toBeVisible();
  await expect(dialog.getByText(/Double bookings: [1-9]/)).toBeVisible();
  await dialog.getByText("Show each one").click();
  await shot(page, "publish-check");
  await expectAccessible(page);
  await dialog.getByLabel("Publish through").fill(await localDay(page, 20));
  await dialog.getByRole("button", { name: /^Publish through/ }).click();
  await expect(page.getByText(/scribes were told what changed/)).toBeVisible();

  // Sam hears once, with just the new shifts.
  // The notices go out just after the publish response.
  const changes = async () =>
    ((await call(scribe, "GET", "/api/notifications")).json.items as { kind: string; title: string }[]).filter((n) => n.kind === "schedule_changed");
  await expect.poll(async () => (await changes()).length).toBe(1);
  expect((await changes())[0]!.title).toMatch(/new shifts? on your schedule/);

  // Turn draft schedules back off so later flows (and the phone run) see published shifts.
  expect((await call(page, "PUT", "/api/calendar/publishing", { enabled: false })).status).toBe(200);
});

test("Day notes and the ops log on the calendar", async ({ page }) => {
  await signIn(page, ADMIN);
  // CLV4: notes are added from the day's menu; a note icon shows only on days that have one.
  await page.goto("/");
  await page.getByRole("button", { name: /^Actions for / }).first().click();
  await page.getByRole("menuitem", { name: "Add a note" }).click();
  const dialog = page.getByRole("dialog", { name: /^Notes for / });
  await dialog.getByLabel("Note for everyone").fill("Dr. Lee in surgery in the morning");
  await dialog.getByRole("button", { name: "Save", exact: true }).first().click();
  await expect(page.getByText("Note saved")).toBeVisible();
  const log = dialog.getByLabel("New ops log entry");
  if (await log.count()) {
    await log.fill("Jordan covering the 8 AM clinic");
    await dialog.getByRole("button", { name: "Add to log" }).click();
    await expect(dialog.getByText("Jordan covering the 8 AM clinic")).toBeVisible();
  }
  await shot(page, "day-notes");
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: /^Note for / }).first()).toBeVisible();
});

test("Planning moved to Coverage; Year view, remote shifts and keyboard shortcuts", async ({ page }) => {
  await signIn(page, ADMIN);
  // CLV2: old Planning links land on Coverage (its Planning section is Coverage's).
  await page.goto("/?tab=planning");
  await expect(page).toHaveURL(/\/coverage#planning$/);

  await page.goto("/");
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Year" }).click();
  await expect(page.getByRole("button", { name: "Next year" })).toBeVisible();
  // Move off the tab so its hover and color transition are done before the contrast check.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  await shot(page, "year");
  await expectAccessible(page);

  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Week" }).click();
  await expect(page.getByRole("button", { name: "Today", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.getByRole("heading", { level: 1 }).click();
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.getByRole("button", { name: "Got it" }).click();
  await page.keyboard.press("n");
  const add = page.getByRole("dialog");
  await add.getByText("More options").click();
  await expect(add.getByText("Virtual (remote) shift")).toBeVisible();
  await shot(page, "remote-shift");
});

test("Calendar on a phone @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/");
  await expect(page.getByRole("button", { name: /^Actions for / }).first()).toBeVisible();
  await shot(page, "calendar-phone");
  // Late in the week the phone list scrolls to today, which can leave the setup card's close button
  // just above the screen; axe's target-size check can't measure a button it can't see, so check from the top.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectAccessible(page);
});
