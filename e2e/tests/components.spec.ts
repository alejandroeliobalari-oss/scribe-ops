/**
 * Component gallery (TOK14, UI round 3 W2): each section of /system/components in light and dark,
 * with axe, a screenshot attached to the report, and the kit's key behaviours: the dialog asks
 * before discarding typed changes (CMP1), Save stays pinned (CMP2), Ctrl Enter saves (FRM19),
 * menus work by keyboard (CMP9), title hints become tooltips (CMP8), tables turn into cards on
 * phones (PHO2) and errors land under the field (FRM6).
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

const SECTIONS = [
  ["overlays", "Dialogs and menus"],
  ["navigation", "Tabs and toggles"],
  ["forms", "Fields"],
  ["lists", "Tables and lists"],
  ["feedback", "Status and feedback"],
  ["phone", "Phone parts"],
] as const;

async function open(page: Page, section: string) {
  await page.goto(`/system/components#${section}`);
  await expect(page.getByRole("heading", { name: "Components", level: 1 })).toBeVisible();
}

for (const scheme of ["light", "dark"] as const) {
  test(`every gallery section passes axe in ${scheme} mode @phone`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page, ADMIN);
    for (const [id, label] of SECTIONS) {
      await open(page, id);
      await expect(page.getByRole("tab", { name: label })).toHaveAttribute("aria-selected", "true");
      await page.waitForLoadState("networkidle");
      await expectAccessible(page);
      await info.attach(`${id}-${scheme}`, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
    }
  });
}

test("the System health page links to the gallery", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/system");
  await page.getByRole("link", { name: "Component gallery" }).click();
  await expect(page).toHaveURL(/\/system\/components/);
});

test("a dialog asks before discarding typed changes and keeps Save in view @phone", async ({ page }) => {
  await signIn(page, ADMIN);
  await open(page, "overlays");
  await page.getByRole("button", { name: "Open a long form" }).click();
  const dialog = page.getByRole("dialog", { name: "New shift" });
  await expect(dialog).toBeVisible();

  // Nothing typed yet: Esc closes at once.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await page.getByRole("button", { name: "Open a long form" }).click();
  await dialog.getByLabel("Scribe name").fill("sam rivera");
  // Save is pinned at the bottom even though the form is longer than the screen.
  await expect(dialog.getByRole("button", { name: "Save" })).toBeInViewport();
  await page.keyboard.press("Escape");
  const ask = page.getByRole("alertdialog", { name: /Discard changes/ });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Keep editing" }).click();
  await expect(dialog.getByLabel("Scribe name")).toHaveValue("Sam Rivera");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(dialog).toBeHidden();
});

test("Ctrl Enter saves a dialog, and a picked date shows its weekday", async ({ page }) => {
  await signIn(page, ADMIN);
  await open(page, "overlays");
  await page.getByRole("button", { name: "Open a long form" }).click();
  const dialog = page.getByRole("dialog", { name: "New shift" });
  await dialog.getByRole("button", { name: "Tomorrow" }).click();
  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString("en-US", { weekday: "short" });
  await expect(dialog.getByText(tomorrow, { exact: true })).toBeVisible();
  await dialog.getByLabel("Scribe name").focus();
  await page.keyboard.press("Control+Enter");
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Shift added")).toBeVisible();
});

test("menus work from the keyboard and title hints become tooltips", async ({ page }) => {
  await signIn(page, ADMIN);
  await open(page, "overlays");
  const trigger = page.getByRole("button", { name: "Actions for Sam Rivera" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Actions for Sam Rivera" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Edit/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Copy" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();

  // Scroll first: any scroll hides a tooltip, and the shell's breadcrumb puts this button at the fold.
  await page.getByRole("button", { name: "Hover me" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(100);
  await page.getByRole("button", { name: "Hover me" }).hover();
  await expect(page.getByRole("tooltip").filter({ hasText: "An old-style title hint, upgraded" })).toBeVisible();
});

test("the data table sorts, and fields show errors under themselves", async ({ page }) => {
  await signIn(page, ADMIN);
  await open(page, "lists");
  const table = page.getByRole("table", { name: "Example scribes" });
  await expect(table.getByRole("row").nth(1)).toContainText("Alex Chen");
  await table.getByRole("button", { name: "Name" }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("Taylor Kim");
  await table.getByRole("button", { name: "Hours" }).click();
  await expect(table.getByRole("row").nth(1)).toContainText("Riley Brooks");

  await open(page, "forms");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Add a phone number so the scribe can be reached about shifts.")).toBeVisible();
  await expect(page.getByLabel("Phone")).toBeFocused();
  await page.getByLabel("Phone").fill("555 010 0100");
  await page.getByLabel("Phone").blur();
  await expect(page.getByLabel("Phone")).toHaveValue("(555) 010-0100");

  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText("Add a title first.")).toBeVisible();
});

test("tables become cards on a phone @phone", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone layout only");
  await signIn(page, ADMIN);
  await open(page, "lists");
  const list = page.getByRole("list", { name: "Example scribes" });
  await expect(list).toBeVisible();
  const card = list.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Alex Chen" }) });
  await expect(card).toContainText("North Clinic");
  await card.getByRole("link", { name: "Alex Chen" }).click();
  await expect(card).toHaveAttribute("data-selected", "true");
  await expect(page.getByRole("table", { name: "Example scribes" })).toHaveCount(0);
});
