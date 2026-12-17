import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Workstream 8 admin tools, once their Feature Flags are on. */
test("Search, view as a scribe, and restore a deleted task", async ({ page }) => {
  await signIn(page, ADMIN);
  for (const key of ["admin_search", "view_as", "restore_deleted", "cover_when_away", "division_settings"]) {
    const status = await page.evaluate(
      async (k) => (await fetch(`/api/flags/${k}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ divisionId: null, enabled: true }) })).status,
      key,
    );
    expect(status).toBe(200);
  }
  await page.reload();
  await expect(page.getByRole("button", { name: /^Search/ }).first()).toBeVisible();

  // Cmd-K finds a scribe and opens them.
  await page.keyboard.press("ControlOrMeta+k");
  const box = page.getByRole("combobox", { name: "Search Roster or type a command" });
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
  await page.goto("/activity");
  const row = page.getByRole("listitem").filter({ hasText: title });
  await row.getByRole("button", { name: "Restore" }).click();
  await expect(row.getByText("Restored")).toBeVisible();
  await expectAccessible(page);
});
