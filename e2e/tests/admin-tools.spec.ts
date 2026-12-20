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
  await expect(page.getByText("Acting as")).toBeVisible();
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
  await page.getByRole("button", { name: "Back to my account" }).click();
  await expect(page.getByText("Acting as")).toBeHidden();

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

/** User type switcher (on View as): jump between user types from the account menu and the viewing bar. */
test("switch between user types without signing out", async ({ page }) => {
  // A scribe with a sign-in, so the Scribe type has someone to show.
  await signIn(page, SCRIBE);
  await page.context().clearCookies();
  await signIn(page, ADMIN);
  await page.getByRole("button", { name: /your account and sign out/ }).first().click();
  const types = page.getByRole("group", { name: "See Roster as" });
  await expect(types.getByRole("button", { name: "Chief Scribe" })).toBeEnabled();
  await types.getByRole("button", { name: "Scribe", exact: true }).click();

  // The scribe portal, as Sam, with the switcher in the bar.
  await expect(page.getByText("Acting as")).toBeVisible();
  await expect(page.getByRole("heading", { name: "My schedule" })).toBeVisible();
  const bar = page.getByRole("status").filter({ hasText: "Acting as" });
  await expect(bar.getByRole("button", { name: "Scribe", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expectAccessible(page);

  // One click to another type.
  await bar.getByRole("button", { name: "Chief Scribe" }).click();
  await expect(bar.getByText("Demo Chief Scribe")).toBeVisible();
  await expect(bar.getByRole("button", { name: "Chief Scribe" })).toHaveAttribute("aria-pressed", "true");

  await bar.getByRole("button", { name: "Back to my account" }).click();
  await expect(page.getByText("Acting as")).toBeHidden();
});
