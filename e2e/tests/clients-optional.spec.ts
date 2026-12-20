import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

/** Companies with or without clients (docs/adr/0067). Screenshots for the PR go to SHOTS when set. */
const shot = async (page: Page, name: string, fullPage = true) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage });
};

test("a company stops using clients, then starts again with Our own @phone", async ({ page }, info) => {
  await signIn(page, ADMIN);
  const phone = info.project.name === "phone";
  try {
    await page.goto("/settings?page=structure");
    await expect(page.getByText(/You schedule staff for: other businesses\./)).toBeVisible();

    // Stop using clients: the dialog says what changes before anything does.
    await page.getByRole("button", { name: "Change who you schedule staff for" }).click();
    const dialog = page.getByRole("dialog", { name: "Who do you schedule staff for?" });
    await dialog.getByText("Our own locations", { exact: true }).click();
    await expect(dialog.getByText(/client pages, client reports and client emails are hidden/i)).toBeVisible();
    await expectAccessible(page);
    await shot(page, `${info.project.name}-stop-clients-dialog`, false);
    await dialog.getByRole("button", { name: "Stop using clients" }).click();
    await expect(page.getByText(/You schedule staff for: our own locations\./)).toBeVisible();
    await expect(page.getByText(/No wall\./)).toBeVisible();
    await shot(page, `${info.project.name}-in-house-structure`);

    // Client pages leave the menu; old links land on Organization.
    if (!phone) {
      const nav = page.getByRole("navigation").first();
      await expect(nav.getByRole("link", { name: "Organization" })).toBeVisible();
      await expect(nav.getByRole("link", { name: "Clients", exact: true })).toHaveCount(0);
      await shot(page, `${info.project.name}-in-house-menu`, false);
    }
    await page.goto("/clients");
    await expect(page).toHaveURL(/\/organization$/);
    await page.goto("/reports");
    await expect(page.getByRole("tab", { name: "Business review" })).toHaveCount(0);

    // Start again: everything goes under one "Our own" client, and nobody is walled apart.
    await page.goto("/settings?page=structure");
    await page.getByRole("button", { name: "Change who you schedule staff for" }).click();
    await dialog.getByText("Both", { exact: true }).click();
    await expect(dialog.getByText(/groups go under one client called Our own/)).toBeVisible();
    await shot(page, `${info.project.name}-start-clients-dialog`, false);
    await dialog.getByRole("button", { name: "Start using clients" }).click();
    await expect(page.getByRole("treeitem", { name: /Our own/ }).first()).toBeVisible();
    await expect(page.getByText(/No wall\./)).toBeVisible();
    await page.getByRole("treeitem", { name: /Our own/ }).first().click();
    await expect(page.getByRole("switch", { name: "Our own locations" }).last()).toHaveAttribute("aria-checked", "true");
    await shot(page, `${info.project.name}-our-own-panel`);
  } finally {
    // Leave the default shape (Clients > Divisions, walled by Client, no clients) for later specs.
    await page.evaluate(async () => {
      let p = (await (await fetch("/api/structure")).json()) as { levels: { id: string; anchor: string | null }[]; nodes: { id: string; ourOwn?: boolean }[] };
      if (!p.levels.some((l) => l.anchor === "client")) {
        await fetch("/api/structure/client-level", { method: "POST" });
        p = await (await fetch("/api/structure")).json();
      }
      for (const n of p.nodes.filter((x) => x.ourOwn)) await fetch(`/api/structure/nodes/${n.id}`, { method: "DELETE" });
      const client = p.levels.find((l) => l.anchor === "client");
      await fetch("/api/structure/wall", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ levelId: client?.id ?? null }) });
    });
  }
});
