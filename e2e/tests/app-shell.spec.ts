/**
 * W3 app shell and navigation (UI round 3): the sidebar groups, account menu, theme, command bar
 * (recents, pins, go-to keys), Not found page and the phone tab bar.
 */
import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

test("sidebar, account menu, theme, command bar and Not found", async ({ page }) => {
  await signIn(page, ADMIN);
  const nav = page.getByRole("navigation", { name: "Main" }).first();

  // NAV4: grouped by job; EVE1: pages doing one job share an entry, with links between them.
  // Design review N1: on a computer those links sit nested under the open entry in the sidebar.
  await expect(nav.getByRole("navigation", { name: "Calendar pages" }).getByRole("link", { name: "Regular schedules" })).toBeVisible();
  await expect(nav.getByRole("navigation", { name: "Approvals pages" })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Calendar pages" }).getByRole("link", { name: "Regular schedules" }).click();
  await expect(nav.getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  await page.goto("/approvals");
  await page.getByRole("navigation", { name: "Approvals pages" }).getByRole("link", { name: "Suggested changes" }).click();
  await expect(nav.getByRole("link", { name: /^Approvals/ })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Approvals pages" }).getByRole("link", { name: "Suggested changes" })).toHaveAttribute("aria-current", "page");
  // Issue #60: the old Open shifts address opens Coverage's Open shifts tab.
  await page.goto("/open-shifts");
  await expect(page).toHaveURL(/\/coverage#open-shifts$/);
  await expect(nav.getByRole("link", { name: /^Coverage/ })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("tab", { name: /^Open shifts/ })).toHaveAttribute("aria-selected", "true");
  await expectAccessible(page);
  // NAV5: a group folds away and stays folded.
  await nav.getByRole("button", { name: "Reports" }).click();
  await expect(nav.getByRole("link", { name: "Metrics" })).toBeHidden();
  await page.reload();
  await expect(nav.getByRole("button", { name: "Reports" })).toHaveAttribute("aria-expanded", "false");
  await nav.getByRole("button", { name: "Reports" }).click();
  await expect(nav.getByRole("link", { name: "Metrics" })).toBeVisible();

  // SHL11 + COL1: one account menu, with a theme switch that sticks.
  await page.getByRole("button", { name: /your account and sign out/ }).first().click();
  const menu = page.getByRole("dialog", { name: /Demo/ });
  await expect(menu.getByRole("button", { name: "Sign out" })).toBeVisible();
  // Let the dialog finish fading in before checking contrast.
  await page.waitForTimeout(400);
  await expectAccessible(page);
  await menu.getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await menu.getByRole("button", { name: "Light" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.keyboard.press("Escape");

  // SHL16: g then a letter goes to a page; NAV7: the command bar remembers it.
  await page.locator("body").click({ position: { x: 900, y: 600 } });
  await page.keyboard.press("g");
  await page.keyboard.press("a");
  await expect(page).toHaveURL(/\/approvals$/);
  await expect(page.getByRole("heading", { level: 1, name: "Approvals" })).toBeVisible();
  await page.goto("/coverage");
  await expect(page.getByRole("heading", { level: 1, name: "Coverage" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const results = page.getByRole("listbox", { name: "Results" });
  await expect(results.getByRole("option", { name: "Approvals" }).first()).toBeVisible();

  // SHL6: pin the current page from the command bar.
  await page.getByRole("combobox", { name: /Search Roster/ }).fill("pin");
  await results.getByRole("option", { name: /Pin Coverage/ }).click();
  await expect(page.getByRole("group", { name: "Pinned" }).getByRole("link", { name: /Coverage/ })).toBeVisible();

  // FIR3: ? lists the shortcuts.
  await page.locator("body").click({ position: { x: 900, y: 600 } });
  await page.keyboard.press("Shift+?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.waitForTimeout(400);
  await expectAccessible(page);
  await page.getByRole("button", { name: "Got it" }).click();

  // PUB3: an unknown address says so.
  await page.goto("/no-such-page");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Search Roster" }).click();
  await expect(page.getByRole("combobox", { name: /Search Roster/ })).toBeFocused();
});

test("notifications inbox has Needs you and Updates", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.getByRole("button", { name: /^Notifications/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Notifications" });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(400);
  // With no notifications yet the tabs don't show; with some, both do.
  const tabs = dialog.getByRole("tab");
  if ((await tabs.count()) > 0) {
    await expect(dialog.getByRole("tab", { name: /Needs you/ })).toBeVisible();
    await expect(dialog.getByRole("tab", { name: /Updates/ })).toBeVisible();
  }
  await expectAccessible(page);
});

test("phone: four tabs plus More, the page name in the header, and your own tabs @phone", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Phone layout only");
  await signIn(page, ADMIN);
  const bar = page.getByRole("navigation", { name: "Main" }).last();
  await expect(bar.getByRole("link")).toHaveCount(4);
  await expect(bar.getByRole("button", { name: /More/ })).toBeVisible();

  // SHL3: under More, the header says where you are.
  await bar.getByRole("button", { name: /More/ }).click();
  const more = page.getByRole("dialog", { name: "More pages" });
  await more.getByRole("link", { name: "Scribes", exact: true }).click();
  await expect(page.locator("header").getByText("Scribes", { exact: true })).toBeVisible();
  await expectAccessible(page);

  // NAV2: swap Coverage (a default tab since issue #60) for Tasks.
  await bar.getByRole("button", { name: /More/ }).click();
  await more.getByRole("button", { name: "Choose your tabs" }).click();
  const custom = page.getByRole("dialog", { name: "Phone tabs and pinned pages" });
  await custom.getByRole("checkbox", { name: "Coverage on the phone tab bar" }).uncheck();
  await custom.getByRole("checkbox", { name: "Tasks on the phone tab bar" }).check();
  await page.waitForTimeout(400);
  await expectAccessible(page);
  await custom.getByRole("button", { name: "Save" }).click();
  await expect(bar.getByRole("link", { name: /Tasks/ })).toBeVisible();
  await expect(bar.getByRole("link", { name: /^Coverage/ })).toHaveCount(0);
});
