import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CHIEF, expectAccessible, signIn } from "./helpers";

/** Settings > Roles (docs/adr/0065). Screenshots for the PR go to SHOTS when set. */
const shot = async (page: Page, name: string, fullPage = true) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage });
};

test("makes a custom role and gives it to a Chief Scribe @phone", async ({ page }, info) => {
  const suffix = info.project.name;
  const name = `Regional Lead ${suffix}`;
  await signIn(page, ADMIN);
  try {
    await page.goto("/settings?page=roles");
    const roles = page.getByRole("list").filter({ hasText: "Senior Account Manager" });
    await expect(roles.getByText("Chief Scribe", { exact: true })).toBeVisible();
    await expect(roles.getByText("Built-in")).toHaveCount(3);

    // Add a role, starting from Chief Scribe, that can also edit the directory.
    await page.getByRole("button", { name: "Add role" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a role" });
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByLabel("What it's for").fill("Runs scheduling and the directory for a region.");
    await dialog.getByLabel("Edit the directory").check();
    await dialog.getByLabel("Give tasks to others").check();
    await expect(dialog.getByLabel("Top access")).toBeDisabled();
    await expectAccessible(page);
    await shot(page, `roles-${suffix}-dialog`, false);
    await dialog.getByRole("button", { name: "Add role" }).click();
    await expect(dialog).toBeHidden();
    await expect(roles.getByText(name)).toBeVisible();

    // Give it to the Chief Scribe on the Team page.
    await page.goto("/settings?page=team");
    await page.getByRole("button", { name: "Edit Demo Chief Scribe" }).click();
    const form = page.locator("form").filter({ hasText: "Edit Demo Chief Scribe" });
    await form.getByLabel("Role").selectOption({ label: name });
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(form).toBeHidden();
    await expect(page.getByText(name).first()).toBeVisible();

    await page.goto("/settings?page=roles");
    await expect(roles.filter({ hasText: name }).getByText("Demo Chief Scribe")).toBeVisible();
    await expectAccessible(page);
    await shot(page, `roles-${suffix}`);
  } finally {
    // Leave the default roles behind for later specs.
    await page.evaluate(async (n) => {
      const h = { "content-type": "application/json" };
      const team = (await (await fetch("/api/team/members")).json()) as { userId: string; name: string; divisionIds: string[] }[];
      const chief = team.find((m) => m.name === "Demo Chief Scribe");
      if (chief) await fetch(`/api/team/members/${chief.userId}`, { method: "PATCH", headers: h, body: JSON.stringify({ roleId: "chief_scribe" }) });
      const page = (await (await fetch("/api/roles")).json()) as { roles: { id: string; name: string }[] };
      for (const r of page.roles.filter((x) => x.name === n)) await fetch(`/api/roles/${r.id}`, { method: "DELETE" });
    }, name);
  }
});

test("the Chief Scribe's own permissions follow the role", async ({ page }) => {
  await signIn(page, CHIEF);
  // A Chief Scribe can't change roles, so Settings shows no Roles page.
  await page.goto("/settings?page=roles");
  await expect(page.getByRole("heading", { name: "Manager roles" })).toHaveCount(0);
});
