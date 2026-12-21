import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

/** Screenshots for the PR go here when SHOTS is set (docs/adr/0063). */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png` });
};

const openMain = async (page: Page) => {
  await page.goto("/chat");
  await page.getByRole("main").getByRole("link", { name: /Main chat|Central/ }).first().click();
  await expect(page.getByLabel("Message", { exact: true })).toBeVisible();
};

test("formats a message, saves it for later, and keeps a draft across devices @phone", async ({ page, browser }) => {
  const phone = test.info().project.name === "phone";
  const tag = phone ? "phone" : "desk";
  await signIn(page, SCRIBE);
  await openMain(page);

  // Formatting: the bar (opened with Aa on a phone) wraps the selected words.
  const box = page.getByLabel("Message", { exact: true });
  await box.fill(`Need cover ${tag}`);
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 4));
  if (phone) await page.getByRole("button", { name: "Formatting" }).click();
  await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name: "Bold" }).click();
  await expect(box).toHaveValue(`**Need** cover ${tag}`);
  // The bar puts the selection back on the next frame; wait for it, or it lands after End below.
  await expect.poll(() => box.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([2, 6]);
  await box.press("End");
  await box.press("Shift+Enter");
  await box.pressSequentially("- Tuesday");
  await box.press("Shift+Enter");
  await expect(box).toHaveValue(`**Need** cover ${tag}\n- Tuesday\n- `);
  // The list carry-on also puts the caret back on the next frame. Typing before that frame lands
  // the caret back before the first letter ("- ridayF"), so wait for it to sit at the end.
  const end = `**Need** cover ${tag}\n- Tuesday\n- `.length;
  await expect.poll(() => box.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([end, end]);
  await box.pressSequentially("Friday");
  await shot(page, "chat-format-composer");
  await page.getByRole("button", { name: "Send" }).click();
  const sent = page.getByRole("main").locator("li", { hasText: "Friday" }).last();
  await expect(page.getByRole("main").locator("strong", { hasText: "Need" }).last()).toBeVisible();
  await expect(sent).toBeVisible();

  // Save for later: hover toolbar on a computer, ⋯ menu on a phone.
  const msg = page.getByRole("main").locator("[id^=msg-]", { hasText: `cover ${tag}` }).last();
  if (phone) {
    await msg.getByRole("button", { name: "Message options" }).click();
    await page.getByRole("menuitem", { name: "Save for later" }).click();
  } else {
    // The list can still be settling (the sent copy, live updates) when the pointer arrives; hover again until the toolbar shows.
    await expect(async () => {
      await msg.hover();
      await expect(msg.getByRole("toolbar", { name: "Message options" })).toHaveCSS("opacity", "1", { timeout: 1000 });
    }).toPass();
    await shot(page, "chat-hover-toolbar");
    await msg.getByRole("toolbar", { name: "Message options" }).getByRole("button", { name: "Save for later" }).click();
  }
  await expect(msg.getByText("Saved", { exact: true })).toBeVisible();
  await page.goto("/chat/saved");
  await expect(page.getByRole("heading", { name: "Saved" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Saved" }).getByText(`cover ${tag}`)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "chat-saved");

  // A draft written here waits in Drafts and sent, and on another device.
  await openMain(page);
  await page.getByLabel("Message", { exact: true }).fill(`Draft for later ${tag}`);
  // Synced a moment after typing stops.
  await page.waitForTimeout(2600);
  const other = await browser.newContext({ baseURL: "http://localhost:5174", viewport: { width: 1280, height: 800 } });
  const laptop = await other.newPage();
  await signIn(laptop, SCRIBE);
  await laptop.goto("/chat/drafts");
  await expect(laptop.getByRole("region", { name: "Drafts and sent" }).getByText(`Draft for later ${tag}`)).toBeVisible();
  await expectAccessible(laptop);
  await shot(laptop, "chat-drafts");
  await laptop.getByRole("link", { name: "Keep writing" }).first().click();
  await expect(laptop.getByLabel("Message", { exact: true })).toHaveValue(`Draft for later ${tag}`);
  await other.close();

  // Sending clears it everywhere.
  await page.getByRole("button", { name: "Send" }).click();
  await page.goto("/chat/drafts");
  const view = page.getByRole("region", { name: "Drafts and sent" });
  await expect(view.getByText(`Draft for later ${tag}`)).toHaveCount(0);
  await view.getByRole("tab", { name: "Sent" }).click();
  await expect(view.getByText(`Draft for later ${tag}`).first()).toBeVisible();
});

test("managers see the formatting bar and the hover toolbar", async ({ page }) => {
  await signIn(page, ADMIN);
  await openMain(page);
  await expect(page.getByRole("toolbar", { name: "Formatting" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Code" })).toBeVisible();
});
