import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Provider cancellations: cancel a shift because the provider cancelled their clinic, with notice, and see it in Reports. */
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test("record a provider's same-day clinic cancellation and see it in Reports @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  // A one-off shift the day after tomorrow, 8 to 4 in the site's time zone.
  const made = await page.evaluate(async () => {
    const look = (await (await fetch("/api/shifts/lookups")).json()) as { providers: { id: string; siteIds: string[] }[] };
    const p = look.providers.find((x) => x.siteIds.length)!;
    const day = new Date(Date.now() + 2 * 86_400_000);
    const ymd = day.toISOString().slice(0, 10);
    const r = await fetch("/api/shifts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId: p.id, siteId: p.siteIds[0], scribeId: null, startsAt: `${ymd}T14:00:00.000Z`, endsAt: `${ymd}T22:00:00.000Z` }),
    });
    return { id: ((await r.json()) as { id: string }).id, ymd };
  });

  await page.goto(`/?date=${made.ymd}&shift=${made.id}`);
  const dialog = page.getByRole("dialog", { name: /Edit shift/ });
  await dialog.getByRole("button", { name: "Cancel shift…" }).click();
  const step = dialog.getByRole("group", { name: "Cancel shift" });
  await expect(step.getByLabel("Reason")).toHaveValue("provider_cancelled");
  // They told us the morning of the shift: same day.
  await step.getByLabel("Provider told us on").fill(made.ymd);
  await step.getByLabel("At", { exact: true }).fill("06:30");
  await expect(step.getByText(/^Same day, \d/)).toBeVisible();
  await expectAccessible(page);
  await step.getByRole("button", { name: "Cancel shift" }).scrollIntoViewIfNeeded();
  await shot(page, "provider-cancel-step");
  await step.getByRole("button", { name: "Cancel shift" }).click();
  await expect(page.getByText("Shift cancelled").first()).toBeVisible();

  await page.goto("/reports?tab=cancellations");
  const to = page.getByLabel("To", { exact: true });
  await to.fill(made.ymd);
  await expect(page.getByRole("heading", { name: "Every cancellation" })).toBeVisible();
  await expect(page.getByText(/^Same day, /).first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "provider-cancellations-report");
});
