import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, signIn } from "./helpers";
import budget from "../speed-budget.json" with { type: "json" };

/**
 * PRF7: a speed budget (UI round 3, W11; targets in docs/performance.md). Today, the Calendar and
 * the Open shifts tab on Coverage (admin) and the portal Schedule are timed on a
 * mid-range Android profile: a phone screen, CPU slowed 4x and a fast 3G-like connection. The run
 * fails when a page takes longer than its budget in e2e/speed-budget.json, so a change that makes
 * them slower shows up in the checks instead of on Ale's phone.
 *
 * Measured: from starting the navigation to the page's main content being on screen, and the
 * time the main thread was blocked (long tasks over 50ms). Each page is loaded once to warm the
 * dev server and the cache (as on a phone that has opened Roster before), then timed.
 */
test.describe.configure({ mode: "serial" });

async function slowPhone(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 40, downloadThroughput: (9 * 1024 * 1024) / 8, uploadThroughput: (1.5 * 1024 * 1024) / 8 });
}

async function time(page: Page, path: string, ready: () => Promise<void>) {
  // Long tasks from here on.
  await page.addInitScript(() => {
    (window as unknown as { __blocked: number }).__blocked = 0;
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) (window as unknown as { __blocked: number }).__blocked += Math.max(0, e.duration - 50);
    }).observe({ type: "longtask", buffered: true });
  });
  // A fresh document each time: going to the same address with a #tab would not reload.
  await page.goto("about:blank");
  const start = Date.now();
  await page.goto(path);
  await ready();
  const shown = Date.now() - start;
  const blocked = await page.evaluate(() => Math.round((window as unknown as { __blocked: number }).__blocked));
  return { shown, blocked };
}

test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2.625 });

test("Today stays inside its speed budget on a mid-range phone", async ({ page }) => {
  await signIn(page, ADMIN);
  const ready = () => expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible({ timeout: 30_000 });
  await page.goto("/today");
  await ready();
  await slowPhone(page);
  const r = await time(page, "/today", ready);
  console.log(`speed: Today shown in ${r.shown}ms, main thread blocked ${r.blocked}ms`);
  expect(r.shown, `Today took ${r.shown}ms (budget ${budget.today.shownMs}ms)`).toBeLessThanOrEqual(budget.today.shownMs);
  expect(r.blocked, `Today blocked the main thread for ${r.blocked}ms (budget ${budget.today.blockedMs}ms)`).toBeLessThanOrEqual(budget.today.blockedMs);
});

for (const [name, path, key] of [
  ["Calendar", "/", "calendar"],
  ["Coverage open shifts", "/coverage#open-shifts", "openShifts"],
] as const) {
  test(`${name} stays inside its speed budget on a mid-range phone`, async ({ page }) => {
    await signIn(page, ADMIN);
    const ready = () => expect(page.locator("main").getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
    await page.goto(path);
    await ready();
    await slowPhone(page);
    const r = await time(page, path, ready);
    const b = budget[key];
    console.log(`speed: ${name} shown in ${r.shown}ms, main thread blocked ${r.blocked}ms`);
    expect(r.shown, `${name} took ${r.shown}ms (budget ${b.shownMs}ms)`).toBeLessThanOrEqual(b.shownMs);
    expect(r.blocked, `${name} blocked the main thread for ${r.blocked}ms (budget ${b.blockedMs}ms)`).toBeLessThanOrEqual(b.blockedMs);
  });
}

test("the portal schedule stays inside its speed budget on a mid-range phone", async ({ page }) => {
  await signIn(page, SCRIBE);
  const ready = () => expect(page.locator("main").getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
  await page.goto("/");
  await ready();
  await slowPhone(page);
  const r = await time(page, "/", ready);
  console.log(`speed: portal Schedule shown in ${r.shown}ms, main thread blocked ${r.blocked}ms`);
  expect(r.shown, `Schedule took ${r.shown}ms (budget ${budget.portalSchedule.shownMs}ms)`).toBeLessThanOrEqual(budget.portalSchedule.shownMs);
  expect(r.blocked, `Schedule blocked the main thread for ${r.blocked}ms (budget ${budget.portalSchedule.blockedMs}ms)`).toBeLessThanOrEqual(budget.portalSchedule.blockedMs);
});
