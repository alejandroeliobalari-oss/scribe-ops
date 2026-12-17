import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Coverage looks two weeks ahead by default; the manager can pick another range, past dates included, kept in the URL. */
test("Coverage defaults to the next 2 weeks and lets the manager pick another range, past included", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/coverage");
  const range = page.getByLabel("Show coverage for");
  await expect(range).toHaveValue("14");
  await expect(page.getByText(/unfilled in the next 2 weeks/)).toBeVisible();
  await page.waitForLoadState("networkidle");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/coverage-default.png`, fullPage: true });

  await range.selectOption("56");
  await expect(page).toHaveURL(/days=56/);
  await expect(page.getByText(/unfilled in the next 8 weeks/)).toBeVisible();

  // A shift five days ago that nobody covered, for the look back below.
  const made = await page.evaluate(async () => {
    const lookups = await (await fetch("/api/shifts/lookups")).json();
    const provider = lookups.providers[0];
    const start = new Date(Date.now() - 5 * 86_400_000);
    start.setUTCHours(13, 0, 0, 0);
    const body = { providerId: provider.id, siteId: provider.siteIds?.[0] ?? lookups.sites[0].id, scribeId: null, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 8 * 3_600_000).toISOString() };
    const r = await fetch("/api/shifts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return `${r.status} ${await r.text()}`;
  });
  expect(made, made).toMatch(/^20[01]/);

  // A custom range can look back: here the 30 days before today.
  await range.selectOption("custom");
  const from = page.getByLabel("From");
  const to = page.getByLabel("To", { exact: true });
  await expect(from).toBeVisible();
  const [start, end] = await page.evaluate(() => {
    const day = (n: number) => {
      const d = new Date();
      d.setDate(d.getDate() + n);
      return d.toLocaleDateString("en-CA");
    };
    return [day(-30), day(-1)];
  });
  await from.fill(start);
  await to.fill(end);
  await expect(page).toHaveURL(new RegExp(`from=${start}&to=${end}`));
  await expect(page.getByText(/went unfilled/).first()).toBeVisible();
  await expect(page.getByText("Went unfilled", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Announce" })).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  // The summary fades from 60% back to full while the new range loads; axe must not measure mid-fade.
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: /unfilled/ }).first()).toHaveCSS("opacity", "1");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/coverage-custom.png`, fullPage: true });
  // The counts fade (opacity) while a new range loads, so allow a moment for them to settle.
  await expect(async () => expectAccessible(page)).toPass({ timeout: 5_000 });

  // A link keeps the range; the default leaves the URL clean.
  await page.reload();
  await expect(page.getByLabel("Show coverage for")).toHaveValue("custom");
  await page.getByLabel("Show coverage for").selectOption("14");
  await expect(page).not.toHaveURL(/days=/);
});
