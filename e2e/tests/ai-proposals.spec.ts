import { expect, test } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Workstream 8 part 3: the command bar offer and automation rules, once their Feature Flags are on. */
test("Command bar offers to propose a change, and rules can be added", async ({ page }) => {
  await signIn(page, ADMIN);
  for (const key of ["admin_search", "command_bar", "automation_rules"]) {
    const status = await page.evaluate(
      async (k) => (await fetch(`/api/flags/${k}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ divisionId: null, enabled: true }) })).status,
      key,
    );
    expect(status).toBe(200);
  }
  await page.reload();
  await expect(page.getByRole("button", { name: /^Search/ }).first()).toBeVisible();

  // A plain search stays a search; a change gets the offer, first in the list.
  await page.keyboard.press("ControlOrMeta+k");
  const box = page.getByRole("combobox", { name: "Search Roster or type a command" });
  const results = page.getByRole("listbox", { name: "Results" });
  await box.fill("Sam Riv");
  await expect(results.getByRole("option", { name: /Sam Rivera/ }).first()).toBeVisible();
  await expect(results.getByRole("option", { name: /Propose this change/ })).toHaveCount(0);
  await box.fill("Give Sam's Tuesday shifts to Jamie");
  await expect(results.getByRole("option").first()).toHaveText(/Propose this change: “Give Sam's Tuesday shifts to Jamie”/);
  await expectAccessible(page);
  await page.keyboard.press("Escape");

  // Automation rules in Settings.
  await page.goto("/settings");
  await page.getByLabel("When this happens").selectOption({ label: "A scribe goes On Probation" });
  await page.getByLabel("Then do this").selectOption({ label: "Notify their Chief Scribe" });
  await page.getByRole("button", { name: "Add rule" }).click();
  const rules = page.getByRole("list", { name: "Rules" });
  const rule = rules.getByRole("listitem").filter({ hasText: "When a scribe goes On Probation, notify their Chief Scribe." }).first();
  await expect(rule).toBeVisible();
  await expect(rule.getByText("Hasn't run yet")).toBeVisible();
  const toggle = rule.getByRole("switch");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expectAccessible(page);
  await rule.getByRole("button", { name: /^Remove/ }).click();
  await expect(rules.getByRole("listitem").filter({ hasText: "When a scribe goes On Probation" })).toHaveCount(0);
});
