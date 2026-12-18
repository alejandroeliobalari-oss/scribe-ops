import { expect, test, type Page } from "@playwright/test";
import { SCRIBE, expectAccessible, signIn } from "./helpers";

/** Screenshots for the PR go here when SHOTS is set. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: false });
};

/** Inbox #53: snooze a chat for a while, snooze all chats, and @mention a scribe. */
test("scribes snooze one chat or all chats, and can @mention anyone in the chat @phone", async ({ page }) => {
  // Both projects share one database: each snoozes its own chat.
  const chat = test.info().project.name === "phone" ? /Announcements/ : /Main chat/;
  await signIn(page, SCRIBE);
  await page.getByRole("link", { name: /Chat/ }).first().click();
  await expect(page.getByRole("link", { name: chat })).toBeVisible();

  // One chat, for 8 hours.
  await page.getByRole("link", { name: chat }).click();
  await page.getByRole("button", { name: "Snooze alerts" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("switch", { name: "Still alert me when I'm @mentioned" })).toBeChecked();
  await dialog.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  await expectAccessible(page);
  await shot(page, "snooze-dialog");
  await dialog.getByRole("button", { name: "8 hours" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /Snoozed until/ })).toBeVisible();

  // @ lists people in the chat, not only managers (Announcements: scribes can't post there).
  if (chat.source === "Main chat") {
    await page.getByLabel("Message", { exact: true }).pressSequentially("@");
    await expect(page.getByRole("listbox", { name: "Mention someone" })).toBeVisible();
    await page.getByLabel("Message", { exact: true }).fill("");
  }

  // Turn it back on.
  await page.getByRole("button", { name: /Snoozed until/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Turn alerts back on", exact: true }).click();
  await expect(page.getByRole("button", { name: "Snooze alerts" })).toBeVisible();

  // Every chat at once. (A conversation covers the portal's tabs on a phone: go back to the list.)
  await page.getByRole("link", { name: "Back to chat" }).click();
  await page.getByRole("button", { name: "Snooze all chats" }).click();
  await shot(page, "snooze-all-dialog");
  await page.getByRole("dialog").getByRole("button", { name: "1 hour" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("link", { name: chat }).getByLabel(/Snoozed until/)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "snoozed-list");

  // Leave alerts on for the specs after this one.
  await page.getByRole("button", { name: "Snooze all chats" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Turn alerts back on", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
});
