import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, CHIEF, SCRIBE, expectAccessible, signIn } from "./helpers";

/** Screenshots for the PR go here when SHOTS is set (docs/adr/0023). */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

const setFlag = (page: Page, enabled: boolean) =>
  page.evaluate(
    async (on) =>
      (await fetch("/api/flags/scribe_profiles", { method: "PUT", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ divisionId: null, enabled: on }) }))
        .status,
    enabled,
  );

/** Signs in as someone else in the same tab. */
const switchTo = async (page: Page, email: string) => {
  await page.context().clearCookies();
  await signIn(page, email);
};

/** Turns the flag on from a separate desktop window, so phone runs start signed out. */
async function turnOn(browser: Browser) {
  const ctx = await browser.newContext({ baseURL: "http://localhost:5174", viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  const admin = await ctx.newPage();
  await signIn(admin, ADMIN);
  expect(await setFlag(admin, true)).toBe(200);
  await ctx.close();
}

test("chief scribes edit their own division's scribes and ask another division to change theirs", async ({ page }) => {
  await signIn(page, ADMIN);
  expect(await setFlag(page, true)).toBe(200);

  // The demo chief runs North: Sam is theirs, Alex is in South (no chief, so the senior roles decide).
  await switchTo(page, CHIEF);
  await page.goto("/scribes");
  await expect(page.getByRole("heading", { name: "Scribes" })).toBeVisible();
  await page.getByRole("row", { name: "Edit Sam Rivera" }).click();
  await page.getByLabel("Phone", { exact: true }).fill("555-0142");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Sam Rivera saved")).toBeVisible();

  await page.getByRole("row", { name: "Edit Alex Chen" }).click();
  await expect(page.getByText("Alex Chen is in South")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "South" })).toBeDisabled();
  await page.getByLabel("Phone", { exact: true }).fill("555-0199");
  await page.getByLabel("Other languages").fill("Spanish");
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "chief-request-mode");
  await page.getByRole("button", { name: "Ask to change" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Ask to change Alex Chen")).toBeVisible();
  await dialog.getByLabel("Why (optional)").fill("Alex told me at the clinic; they speak Spanish too.");
  // Let the dialog finish fading in before checking contrast.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
  await expectAccessible(page);
  await shot(page, "chief-request-dialog");
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect(page.getByText("Sent to the Senior Chief Scribe")).toBeVisible();

  await page.goto("/change-requests?box=sent");
  await expect(page.getByTestId("change-request")).toHaveCount(1);
  await expect(page.getByTestId("change-request").getByText("Waiting")).toBeVisible();

  // The senior role approves it; the change lands on Alex.
  await switchTo(page, ADMIN);
  await page.goto("/change-requests");
  const card = page.getByTestId("change-request").filter({ hasText: "Alex Chen" });
  await expect(card).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "change-requests-inbox");
  await card.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Alex Chen updated")).toBeVisible();

  await page.goto("/scribes");
  await page.getByRole("row", { name: "Edit Alex Chen" }).click();
  await page.getByRole("link", { name: "Open profile" }).click();
  await expect(page.getByRole("heading", { name: "Alex Chen" })).toBeVisible();
  await expect(page.getByRole("link", { name: "555-0199" })).toBeVisible();
  await expect(page.getByText("Spanish").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, "scribe-profile");
});

test("scribes see a directory without personal details, and what's on file @phone", async ({ page, browser }) => {
  await turnOn(browser);
  await signIn(page, SCRIBE);
  await page.getByRole("link", { name: "Scribes", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Scribes" })).toBeVisible();
  await expect(page.getByText("taylor.kim@scribeamerica.com")).toBeVisible();
  // Phones show (each scribe can hide theirs); personal emails never do.
  await expect(page.getByRole("link", { name: "555-0101" })).toBeVisible();
  await expect(page.getByText("@example.com")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
  await expectAccessible(page);
  await shot(page, `portal-directory-${test.info().project.name}`);

  await page.getByRole("link", { name: "Me", exact: true }).click();
  await expect(page.getByRole("heading", { name: "On file" })).toBeVisible();
  await expect(page.getByText("North").first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, `portal-on-file-${test.info().project.name}`);
});
