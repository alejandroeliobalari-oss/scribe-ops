import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/**
 * UI round 3, W11 polish sweep: zoom and text size (ACC10), high-contrast modes (ACC7), print
 * (TAB7), long lists (PRF4) and wide rows (TAB1). The speed budget (PRF7) is in speed.spec.ts.
 */

/** The page never scrolls sideways; wide tables scroll inside their own box. */
async function expectNoSidewaysScroll(page: Page) {
  const [overflow, culprit] = await page.evaluate(() => {
    const W = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll("body *")].filter((e) => {
      if (e.getBoundingClientRect().right <= W + 1 || getComputedStyle(e).position === "fixed") return false;
      for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(a).overflowX)) return false;
      return true;
    });
    const leaf = wide.find((e) => ![...e.children].some((c) => c.getBoundingClientRect().right > W + 1));
    return [document.documentElement.scrollWidth - W, leaf ? `${leaf.tagName} "${(leaf.textContent ?? "").trim().slice(0, 40)}"` : ""];
  });
  expect(overflow, `${page.url()} scrolls sideways (${culprit})`).toBeLessThanOrEqual(1);
}

const heading = (page: Page) => expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();

test.describe("400% zoom (ACC10)", () => {
  // A 1280x1024 laptop at 400% zoom is a 320x256 CSS pixel window.
  test.use({ viewport: { width: 320, height: 256 } });
  test("admin Today, Calendar and Scribes reflow at 400% zoom", async ({ page }) => {
    await signIn(page, ADMIN);
    for (const path of ["/today", "/", "/scribes"]) {
      await page.goto(path);
      await heading(page);
      await expectNoSidewaysScroll(page);
    }
    await expectAccessible(page);
  });
});

test("admin pages reflow at 200% browser text size (ACC10)", async ({ page, context }) => {
  // The browser's own text size setting (Settings > Appearance > Font size), not a CSS zoom:
  // breakpoints in rem follow it, as they do on a phone with large text.
  const cdp = await context.newCDPSession(page);
  await cdp.send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  await signIn(page, ADMIN);
  for (const path of ["/today", "/scribes", "/coverage", "/approvals", "/settings", "/reports", "/metrics"]) {
    await page.goto(path);
    await heading(page);
    await expectNoSidewaysScroll(page);
  }
});

test("high-contrast modes keep borders and meaning (ACC7)", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/today");
  await heading(page);
  const border = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--border").trim());
  const normal = await border();
  await page.emulateMedia({ contrast: "more" });
  expect(await border(), "more contrast darkens the hairlines").not.toBe(normal);

  // Windows high contrast: tinted chips lose their fill, so badges keep a real border.
  await page.emulateMedia({ contrast: "no-preference", forcedColors: "active" });
  await page.goto("/approvals");
  await heading(page);
  const badge = page.locator('[data-slot="badge"]').first();
  if (await badge.count()) {
    const w = await badge.evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
    expect(w).toBeGreaterThanOrEqual(1);
  }
  await page.emulateMedia({ forcedColors: "none" });
});

test("pages print without the app around them (TAB7)", async ({ page }) => {
  await signIn(page, ADMIN);
  for (const path of ["/metrics", "/reports", "/attendance#timesheet"]) {
    await page.goto(path);
    await heading(page);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator('[data-vt-static="nav"]')).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    // No buttons on paper.
    expect(await page.locator("main button:visible").count()).toBe(0);
    await page.emulateMedia({ media: "screen" });
  }
});

test("Scribes with 500 rows draws only what's on screen (PRF4)", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.route("**/api/directory/scribes", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const real = (await res.json()) as Array<Record<string, unknown> & { id: string; name: string }>;
    const many = Array.from({ length: 500 }, (_, i) => ({ ...real[i % real.length]!, id: `bulk-${i}`, name: `Bulk Scribe ${String(i).padStart(3, "0")}` }));
    await route.fulfill({ response: res, json: many });
  });
  await page.goto("/scribes");
  await expect(page.getByRole("row", { name: /Bulk Scribe 000/ })).toBeVisible();
  const drawn = await page.locator('[data-slot="data-table"] tbody tr:not([data-spacer])').count();
  expect(drawn, "only the rows near the screen are drawn").toBeLessThan(120);
  // Scrolling to the end brings the last rows in (rows are measured as they draw, so keep going).
  const last = page.getByRole("row", { name: /Bulk Scribe 499/ });
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(last).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.unroute("**/api/directory/scribes");
});

test.describe("wide monitor (TAB1)", () => {
  test("Approvals rows stop at about 960px", async ({ page }) => {
    await signIn(page, ADMIN);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto("/approvals");
    await heading(page);
    const list = page.getByRole("list", { name: "Waiting for approval" });
    if (await list.count()) {
      const w = await list.evaluate((el) => el.closest('[data-slot="card"]')!.getBoundingClientRect().width);
      expect(w).toBeLessThanOrEqual(961);
    }
  });
});
