import { expect, test } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

/** Workstream 8 admin tools, once their Feature Flags are on. */
test("Search, view as a scribe, and restore a deleted task", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.reload();
  await expect(page.getByRole("button", { name: /^Search/ }).first()).toBeVisible();

  // Cmd-K finds a scribe and opens them.
  await page.keyboard.press("ControlOrMeta+k");
  const box = page.getByRole("combobox", { name: "Search Roster, go to a page or ask a question" });
  const results = page.getByRole("listbox", { name: "Results" });
  await box.fill("Sam Riv");
  await expect(results.getByRole("option", { name: /Sam Rivera/ }).first()).toBeVisible();
  await expectAccessible(page);
  await box.press("Enter");
  await expect(page).toHaveURL(/\/scribes/);

  // View as: act as someone, with a way back.
  await page.keyboard.press("ControlOrMeta+k");
  await results.getByRole("option", { name: "View Roster as someone else…" }).click();
  // Only people with a sign-in can be acted as; the seed's demo Chief Scribe is enough.
  await results.getByRole("option", { name: /Demo Chief Scribe/ }).click();
  await expect(page.getByRole("button", { name: /Demo Chief Scribe.*your account and sign out/ }).first()).toBeVisible();
  // Changes save as that person, and the Activity Log names the real person too.
  const saved = await page.evaluate(async () => {
    const who = sessionStorage.getItem("roster.viewAs") ?? "";
    const headers = { "content-type": "application/json", "x-roster-view-as": who };
    const r = await fetch("/api/tasks", { method: "POST", headers, body: JSON.stringify({ title: "Saved while acting as a chief" }) });
    const { id } = (await r.json()) as { id: string };
    await fetch(`/api/tasks/${id}`, { method: "DELETE", headers });
    return r.status;
  });
  expect(saved).toBeLessThan(300);
  // Back to your own account from the account menu's switch-user list.
  await page.getByRole("button", { name: /your account and sign out/ }).first().click();
  await page.getByRole("region", { name: /Switch user/ }).getByRole("button", { name: /Demo Senior Chief/ }).click();
  await expect(page.getByRole("button", { name: /Demo Senior Chief.*your account and sign out/ }).first()).toBeVisible();

  // Delete a task, then restore it from Activity.
  const title = `Restore me ${Date.now()}`;
  const id = await page.evaluate(async (t) => {
    const r = await fetch("/api/tasks", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: t }) });
    return ((await r.json()) as { id: string }).id;
  }, title);
  await page.evaluate(async (t) => fetch(`/api/tasks/${t}`, { method: "DELETE" }), id);
  await page.goto("/activity#deleted");
  const row = page.getByRole("listitem").filter({ hasText: title });
  await row.getByRole("button", { name: "Restore" }).click();
  await expect(row.getByText("Restored")).toBeVisible();
  await expectAccessible(page);
});

/** Switch user (on View as): local and staging only, from the account menu of every shell. */
test("switch user from the account menu without signing out", async ({ page }) => {
  // A scribe with a sign-in, so there's a scribe to switch to.
  await signIn(page, SCRIBE);
  await page.context().clearCookies();
  await signIn(page, ADMIN);
  await page.getByRole("button", { name: /your account and sign out/ }).first().click();
  const list = page.getByRole("region", { name: /Switch user/ });
  // You first, with a check; everyone else with their role badge.
  await expect(list.getByRole("button").first()).toHaveAttribute("aria-current", "true");
  await expect(list.getByRole("button", { name: /Demo Chief Scribe\s*Chief Scribe/ })).toBeVisible();
  await expectAccessible(page);
  await list.getByRole("button", { name: /Sam Rivera/ }).click();

  // The scribe portal as Sam; its account menu has the same list.
  await expect(page.getByRole("heading", { name: "My schedule" })).toBeVisible();
  await page.getByRole("button", { name: /^Sam/ }).first().click();
  await page.getByRole("menuitem", { name: /Demo Chief Scribe/ }).click();

  // The admin app as the chief, then back to your own account.
  await expect(page.getByRole("button", { name: /Demo Chief Scribe.*your account and sign out/ }).first()).toBeVisible();
  await page.getByRole("button", { name: /your account and sign out/ }).first().click();
  await page.getByRole("region", { name: /Switch user/ }).getByRole("button", { name: /Demo Senior Chief/ }).click();
  await expect(page.getByRole("button", { name: /Demo Senior Chief.*your account and sign out/ }).first()).toBeVisible();
});
