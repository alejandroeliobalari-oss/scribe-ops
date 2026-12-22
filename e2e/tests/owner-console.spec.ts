/**
 * Owner console and support access (docs/adr/0071): Roster staff sign in apart from any company,
 * find the ones people started, suspend and close them, and look inside only when let in.
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, expectAccessible, signIn } from "./helpers";

const STAFF = "owner@roster.example";

async function staffSignIn(page: Page, path = "/owner") {
  await page.goto(path);
  await page.getByLabel("Dev login (local only)").fill(STAFF);
  await page.getByLabel("Dev login (local only)").press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Companies" })).toBeAttached();
}

test("staff see every company, and others are turned away", async ({ page }) => {
  await page.goto("/owner");
  await expect(page.getByRole("heading", { name: "Owner console" })).toBeVisible();
  await expectAccessible(page);
  await page.getByLabel("Dev login (local only)").fill(ADMIN);
  await page.getByLabel("Dev login (local only)").press("Enter");
  await expect(page.getByRole("alert")).toContainText("isn't on the Roster staff list");
  await staffSignIn(page);
  const table = page.getByRole("table", { name: "Companies" });
  await expect(table.getByRole("row").filter({ hasText: "Bright Clinics" })).toContainText("Active");
  await expectAccessible(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Health" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Recent errors" })).toBeVisible();
  await expectAccessible(page);
});

test("suspend from Sign-ups, then close, export and reopen", async ({ page, browser }) => {
  const theirs = await (await browser.newContext()).newPage();
  await signIn(theirs, "dana@bright.example");
  await expect(theirs.getByRole("navigation", { name: "Main" }).first()).toBeVisible();

  await staffSignIn(page);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Sign-ups" }).click();
  const row = page.getByRole("table", { name: "Sign-ups" }).getByRole("row").filter({ hasText: "Bright Clinics" });
  await expect(row).toContainText("dana@bright.example");
  await row.getByRole("button", { name: "Actions for Bright Clinics" }).click();
  await page.getByRole("menuitem", { name: "Suspend" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Suspend company" }).click();
  await expect(row).toContainText("Suspended");
  await expectAccessible(page);

  // Their open page says why.
  await theirs.reload();
  await expect(theirs.getByRole("alert")).toContainText("Your company's Roster is paused");

  await row.click();
  await expect(page.getByText("Bright Clinics is suspended")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Resume company" }).click();
  await expect(page.getByText("Bright Clinics is suspended")).toBeHidden();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Close company" }).click();
  const close = page.getByRole("dialog").getByRole("button", { name: "Close company" });
  await expect(close).toBeDisabled();
  await page.getByLabel("Type Bright Clinics to close it").fill("bright clinics");
  await close.click();
  await expect(page.getByText("Bright Clinics is closed", { exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export its data" }).click();
  expect((await download).suggestedFilename()).toMatch(/^roster-bright-clinics-.*\.zip$/);
  await page.getByRole("button", { name: "Reopen company" }).click();
  await expect(page.getByText("Reopened Bright Clinics")).toBeVisible();
  await theirs.context().close();
});

test("staff give a company its own numbers", async ({ page, browser }) => {
  await staffSignIn(page);
  await page.getByRole("table", { name: "Companies" }).getByRole("row").filter({ hasText: "Bright Clinics" }).click();
  await page.getByRole("button", { name: "Change numbers" }).click();
  const dialog = page.getByRole("dialog");
  // A retry starts from whatever the last try saved.
  await dialog.getByLabel("Text number").fill("555 1234");
  await dialog.getByLabel("WhatsApp number").fill("+15557770002");
  await dialog.getByLabel("WhatsApp phone number ID").fill("");
  await dialog.getByRole("button", { name: "Save numbers" }).click();
  await expect(dialog.getByText("Write the number like +15551234567.")).toBeVisible();
  await expectAccessible(page);
  await dialog.getByLabel("Text number").fill("+15557770001");
  await dialog.getByRole("button", { name: "Save numbers" }).click();
  await expect(dialog.getByText("WhatsApp needs both the number and its phone number id.")).toBeVisible();
  await dialog.getByLabel("WhatsApp phone number ID").fill("7770002");
  await dialog.getByRole("button", { name: "Save numbers" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Set numbers for Bright Clinics: texts +15557770001, WhatsApp +15557770002").first()).toBeVisible();
  await expectAccessible(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/owner-numbers.png` });

  // Its managers see them in their own Settings.
  const theirs = await (await browser.newContext()).newPage();
  await signIn(theirs, "dana@bright.example");
  await theirs.goto("/settings?page=company");
  await expect(theirs.locator("#company-numbers")).toContainText("+15557770001");
  await theirs.context().close();

  // Empty puts it back on the shared numbers.
  await page.getByRole("button", { name: "Change numbers" }).click();
  for (const label of ["Text number", "WhatsApp number", "WhatsApp phone number ID"]) await dialog.getByLabel(label).fill("");
  await dialog.getByRole("button", { name: "Save numbers" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Set numbers for Bright Clinics: texts shared, WhatsApp shared").first()).toBeVisible();
});

test("support looks inside only while the company allows it", async ({ page, browser }) => {
  await signIn(page, ADMIN);
  // A retry starts from no access, whatever the last try left on.
  await page.evaluate(() => fetch("/api/support-access/end", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
  await page.goto("/settings#security");
  const card = page.locator("#support-access");
  await card.getByLabel("Let support in for").selectOption("1");
  await card.getByLabel("What should they look at?").fill("The calendar looks empty");
  await card.getByRole("button", { name: "Let support in" }).click();
  await expect(card.getByRole("button", { name: "End access now" })).toBeVisible();
  await expectAccessible(page);

  const staff = await (await browser.newContext()).newPage();
  await staffSignIn(staff);
  await staff.getByRole("table", { name: "Companies" }).getByRole("row").filter({ hasText: "Demo scribe team" }).click();
  await expect(staff.getByText("The calendar looks empty")).toBeVisible();
  await staff.getByRole("button", { name: "Look inside" }).click();
  const bar = staff.getByRole("region", { name: "Support access" });
  await expect(bar).toContainText("as Roster support");
  await staff.goto("/providers");
  await expect(staff.getByRole("heading", { level: 1, name: "Providers" })).toBeVisible();
  await expect(bar).toBeVisible();
  await expectAccessible(staff);
  await staff.goto("/chat");
  await expect(staff.getByText("Messages stay closed to Roster support.")).toBeVisible();

  // The company sees it, and ending it shuts support out at once.
  await page.reload();
  const opened = card.getByRole("group", { name: "Access now" }).locator("details");
  await opened.locator("summary").click();
  await expect(opened.getByText("Directory", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "End access now" }).click();
  await expect(card.getByRole("button", { name: "Let support in" })).toBeVisible();
  await staff.goto("/sites");
  await expect(staff.getByRole("alert")).toContainText("Support access to that company has ended");
  await staff.context().close();
});

test("the console works on a phone @phone", async ({ page }) => {
  await staffSignIn(page);
  await page.getByRole("button", { name: /Bright Clinics/ }).or(page.getByRole("link", { name: /Bright Clinics/ })).first().click();
  await expect(page.getByRole("heading", { level: 2, name: "Contacts" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await expectAccessible(page);
});
