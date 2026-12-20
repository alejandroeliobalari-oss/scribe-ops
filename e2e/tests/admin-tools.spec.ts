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

  // View as: read-only, with a way back.
  await page.keyboard.press("ControlOrMeta+k");
  await results.getByRole("option", { name: "View Roster as someone else…" }).click();
  // Only people with a sign-in can be viewed as; the seed's other demo managers are enough.
  await results.getByRole("option").first().click();
  await expect(page.getByText("Viewing as")).toBeVisible();
  // Read-only: the API refuses any change sent while viewing as someone.
  const blocked = await page.evaluate(async () => {
    const who = sessionStorage.getItem("roster.viewAs") ?? "";
    const r = await fetch("/api/tasks", { method: "POST", headers: { "content-type": "application/json", "x-roster-view-as": who }, body: JSON.stringify({ title: "Should not save" }) });
    return r.status;
  });
  expect(blocked).toBe(403);
  await page.getByRole("button", { name: "Stop viewing" }).click();
  await expect(page.getByText("Viewing as")).toBeHidden();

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

  // The scribe portal, read-only, with the switcher in the bar.
  await expect(page.getByText("Viewing as")).toBeVisible();
  await expect(page.getByRole("heading", { name: "My schedule" })).toBeVisible();
  const bar = page.getByRole("status").filter({ hasText: "Viewing as" });
  await expect(bar.getByRole("button", { name: "Scribe", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expectAccessible(page);

  // One click to another type.
  await bar.getByRole("button", { name: "Chief Scribe" }).click();
  await expect(bar.getByText("Demo Chief Scribe")).toBeVisible();
  await expect(bar.getByRole("button", { name: "Chief Scribe" })).toHaveAttribute("aria-pressed", "true");

  await bar.getByRole("button", { name: "Stop viewing" }).click();
  await expect(page.getByText("Viewing as")).toBeHidden();
});
