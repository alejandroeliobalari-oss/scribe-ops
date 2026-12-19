import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** UI round 3, W4: Today and Calendar. The "done when" checks from the brief, plus the new controls. */
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test.describe("one today (TDY3)", () => {
  // A device far ahead of Eastern time: its own date differs from the organization's most of the day.
  test.use({ timezoneId: "Pacific/Kiritimati" });
  test("Today and the Calendar agree on the date whatever the device's time zone", async ({ page }) => {
    await signIn(page, ADMIN);
    await page.goto("/today");
    const label = await page.getByText(/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), [A-Z][a-z]+ \d+\./).first().textContent();
    const day = Number(/ (\d+)\./.exec(label ?? "")?.[1]);
    expect(day).toBeGreaterThan(0);
    await expect(page.getByText(/follow Eastern time/).first()).toBeVisible();
    await page.goto("/");
    const today = page.locator("[aria-current=date]").first();
    await expect(today).toBeVisible();
    await expect(today).toContainText(String(day));
  });
});

test("Today: one sentence, act from a card, customize the cards", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/today");
  // The sentence takes one of three forms: "Nothing needs you right now.", "1 shift is open in the next
  // 48 hours. Nothing else needs you.", or, with two or more things, "2 call-outs today and 3 requests are
  // waiting for approval." The last has no "needs you", so match the shape, not the words.
  await expect(page.locator("p[aria-live=polite]").filter({ hasText: /^(Nothing needs you right now\.|\d+ .+\.)$/ }).first()).toBeVisible();
  // Customize: hide Mentions, then reset.
  await page.getByRole("button", { name: "Customize" }).click();
  const dialog = page.getByRole("dialog", { name: "Customize Today" });
  await dialog.getByLabel("Mentions", { exact: true }).uncheck();
  await dialog.getByRole("button", { name: "Move Mentions up" }).click();
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Mentions", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Customize" }).click();
  await page.getByRole("dialog", { name: "Customize Today" }).getByRole("button", { name: "Reset" }).click();
  await expect(page.getByText("Mentions", { exact: true }).first()).toBeVisible();

  // Division chips narrow Today to one Division.
  const chips = page.getByRole("group", { name: "Division" });
  if (await chips.count()) {
    await chips.getByRole("button").nth(1).click();
    await expect(page).toHaveURL(/division=/);
    await chips.getByRole("button", { name: "All divisions" }).click();
  }
  // Open shifts soon carry Suggest and Assign.
  const open = page.getByRole("list", { name: "Open in the next 48 hours" });
  if (await open.count()) {
    await expect(open.getByRole("button", { name: /^Suggest a scribe for/ }).first()).toBeVisible();
    await expect(open.getByRole("link", { name: /^Assign / }).first()).toBeVisible();
  }
  await expectAccessible(page);
  await shot(page, "w4-today");

  // Wall display: full screen, large type; Exit returns.
  await page.getByRole("button", { name: "Wall display" }).click();
  await expect(page.getByRole("region", { name: "Today on the wall" })).toBeVisible();
  await page.getByRole("button", { name: "Exit wall display" }).click();
  await expect(page.getByRole("region", { name: "Today on the wall" })).toBeHidden();
});

test("New shift shows six fields first and starts with no provider @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/");
  await page.getByRole("button", { name: "Add shift" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New shift" });
  await expect(dialog).toBeVisible();
  // FRM11: no silent first-in-list provider.
  await expect(dialog.getByLabel("Provider", { exact: true })).toHaveValue("");
  // FRM10: provider, site, date, start, end and scribe before More options.
  const fields = dialog.locator("input:visible, select:visible, textarea:visible");
  expect(await fields.count()).toBeLessThanOrEqual(6);
  await expect(dialog.getByText("Bonus ($)")).toBeHidden();
  await expect(dialog.getByRole("button", { name: "Add shift" })).toBeInViewport();
  // FRM12: a provider narrows the sites to where they work.
  const provider = dialog.getByLabel("Provider", { exact: true });
  const firstProvider = await provider.locator("option").nth(1).getAttribute("value");
  await provider.selectOption(firstProvider!);
  await expect(dialog.getByLabel("Site", { exact: true })).not.toHaveValue("");
  // FRM14: the length shows as times change.
  await dialog.getByLabel("End").fill("16:00");
  await expect(dialog.getByText("8 h")).toBeVisible();
  await dialog.getByText("More options").click();
  await expect(dialog.getByText("Bonus ($)")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "w4-new-shift");
});

test("Timeline fits the week beside the open shifts panel at 1360px", async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 860 });
  await signIn(page, ADMIN);
  await page.goto("/?view=timeline");
  await expect(page.getByRole("complementary", { name: "Open shifts" })).toBeVisible();
  const headers = page.locator("thead th[scope=col]");
  // Provider, seven days, Hours.
  await expect(headers).toHaveCount(9);
  for (let i = 1; i <= 7; i++) await expect(headers.nth(i)).toBeInViewport({ ratio: 1 });
  await expectAccessible(page);
  await shot(page, "w4-timeline");
});

test("Year opens on this month; Month view shows counts", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/?view=year");
  await expect(page.getByRole("button", { name: "Next year" })).toBeVisible();
  const region = page.getByRole("region", { name: /^Coverage in \d{4}/ });
  await expect.poll(async () => region.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await page.goto("/?view=month");
  await expect(page.getByRole("list", { name: /^Shifts in / })).toBeVisible();
  await expectAccessible(page);
});

test("Move a shift with the keyboard, then undo it", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/");
  const chip = page.locator("[data-shift-id]").first();
  await chip.focus();
  // CLV17: arrow keys walk between shifts.
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("[data-shift-id]:focus")).toHaveCount(1);
  // ACC5: pick up, choose the next day, drop.
  await page.keyboard.press("m");
  await expect(page.getByText(/Moving to .*Enter drops/)).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/shift moved to /)).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Change undone")).toBeVisible();
});

test("Long-press menu and Move to… on a phone @phone", async ({ page, isMobile }) => {
  test.skip(!isMobile, "touch only");
  await signIn(page, ADMIN);
  await page.goto("/");
  // PHO4: the open shifts panel starts closed on phones, with its count on the button.
  await expect(page.getByRole("complementary", { name: "Open shifts" })).toBeHidden();
  await expect(page.getByRole("button", { name: /^Open shifts/ })).toBeVisible();
  const chip = page.locator("[data-shift-id]:visible").first();
  await chip.dispatchEvent("contextmenu");
  const menu = page.getByRole("menu", { name: /^Actions for / });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: "Move to…" }).click();
  await expect(page.getByRole("dialog", { name: "Move shift to…" })).toBeVisible();
  // Let the dialog finish fading in, so the contrast check sees its final colours.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  await expectAccessible(page);
  await shot(page, "w4-move-to");
});
