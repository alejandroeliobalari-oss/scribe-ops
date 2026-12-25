import { expect, test } from "@playwright/test";
import { ADMIN, CHIEF, SCRIBE, closeTour, expectAccessible, signIn } from "./helpers";

/**
 * Chief daily operations (round-three ideas WS6, docs/adr/0047): the on-call rota and backups,
 * the call list, Today's risk check and on-call card, the settings card, and scribes confirming
 * their shifts.
 */
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};
const orgWeekday = () => new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "America/New_York" }).format(new Date());

test("set the on-call rota, repeat it, and name a backup @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/coverage#on-call");
  await expect(page.getByRole("heading", { name: "On-call rota" })).toBeVisible();
  // Per division: untick "same person for every division".
  const same = page.getByLabel(/Same person for every division/);
  if (await same.isChecked()) await same.uncheck();
  await page.getByLabel(`North, ${orgWeekday()}`).selectOption({ label: "Demo Chief Scribe" });
  await expect(page.getByText(`Demo Chief Scribe is on call ${orgWeekday()}.`)).toBeVisible();
  await page.getByRole("button", { name: "Repeat this week" }).click();
  const repeat = page.getByRole("dialog", { name: /^Repeat the week of/ });
  await repeat.getByRole("button", { name: "Repeat" }).click();
  await expect(page.getByText(/Copied to the next 4 weeks\.|Nothing to copy/)).toBeVisible();

  await page.getByLabel("Backup for Demo Chief Scribe").selectOption({ label: "Demo Senior Chief" });
  await expect(page.getByText("Backup saved.")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "on-call-rota");
});

test("a chief only sees and edits their own division's rota", async ({ page }) => {
  await signIn(page, CHIEF);
  await page.goto("/coverage#on-call");
  await expect(page.getByLabel(`North, ${orgWeekday()}`)).toBeVisible();
  await expect(page.getByLabel(`South, ${orgWeekday()}`)).toHaveCount(0);
  // Chiefs see only their own backup row.
  await expect(page.getByText("Demo Chief Scribe (you)")).toBeVisible();
  await expect(page.getByLabel("Backup for Demo Senior Chief")).toHaveCount(0);
});

test("call down the list for an open shift and note each call", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/coverage");
  await page.getByRole("button", { name: /^Call list for / }).first().click();
  const dialog = page.getByRole("dialog", { name: "Call list" });
  await expect(dialog.getByText(/Nobody called yet\.|called so far/)).toBeVisible();
  const first = dialog.getByRole("group", { name: /^What happened with / }).first();
  await first.getByRole("button", { name: "No answer" }).click();
  await expect(page.getByText("No answer: saved on the shift's history.")).toBeVisible();
  await expect(first.getByRole("button", { name: "No answer" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByText(/1 of \d+ called so far\./)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "call-list");
  await dialog.getByRole("button", { name: "Done" }).click();
});

test("Today shows tomorrow's risks and who is on call @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Tomorrow's risk check" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^On call (now|tonight)$/ })).toBeVisible();
  // The seeded shift tomorrow: a new scribe with a provider who has never had a shift.
  await expect(page.getByRole("list", { name: "Tomorrow's shifts to check" }).getByText("New scribe").first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "today-risks");
});

test("settings: office hours, risk check and confirmations", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/settings?page=filling");
  const card = page.getByText("Chief daily operations", { exact: true });
  await expect(card).toBeVisible();
  await page.getByLabel("Confirm shifts up to").fill("10");
  await page.getByRole("button", { name: "Save" }).last().click();
  await expect(page.getByText("Chief daily operations saved.")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "settings");
});

test("a scribe confirms their coming shifts @phone", async ({ page }) => {
  // A shift for Sam six days out, so there's always one to confirm whatever the time of day.
  await signIn(page, ADMIN);
  await page.evaluate(async () => {
    const day = new Date(Date.now() + 6 * 86_400_000).toISOString().slice(0, 10);
    await fetch("/api/shifts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId: "prv_1", siteId: "site_north", scribeId: "scr_1", startsAt: `${day}T14:00:00.000Z`, endsAt: `${day}T18:00:00.000Z` }),
    });
  });
  await page.context().clearCookies();
  await signIn(page, SCRIBE);
  await closeTour(page);
  const card = page.getByRole("region", { name: "Confirm your shifts" });
  await expect(card).toBeVisible();
  await expectAccessible(page);
  await shot(page, "portal-confirm");
  await card.getByRole("button", { name: /^Confirm (shift|all \d+)$/ }).click();
  await expect(page.getByText(/Confirmed \d+ shifts?\. Thanks!/)).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(page.getByText("Confirmed", { exact: true }).first()).toBeVisible();
});
