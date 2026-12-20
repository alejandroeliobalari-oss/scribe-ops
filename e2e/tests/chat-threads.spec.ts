import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

/** Chat threads, reactions and editing (docs/adr/0061). Screenshots for the PR when SHOTS is set. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png` });
};

const switchTo = async (page: Page, email: string) => {
  await page.context().clearCookies();
  await signIn(page, email);
};

/** The conversation (not the thread) on screen. */
const conversation = (page: Page) => page.locator("section").filter({ has: page.getByLabel("Message", { exact: true }) }).first();
/** The message's More menu, opened from its hover toolbar. */
const more = async (page: Page, text: string) => {
  const row = page.locator(".group\\/msg").filter({ hasText: text }).last();
  await row.hover();
  await row.getByRole("button", { name: "More actions for this message" }).click();
};

test("reply in a thread, react, edit, and find it in Threads @phone", async ({ page }) => {
  const phone = test.info().project.name === "phone";
  const question = phone ? "Who can cover the Friday clinic?" : "Who can cover the Thursday clinic?";

  // A manager asks in the Main chat, then fixes a typo.
  await signIn(page, ADMIN);
  await page.goto("/chat");
  await page.getByRole("main").getByRole("link", { name: /Main chat/ }).click();
  await page.getByLabel("Message", { exact: true }).fill(`${question} 8 am start`);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(conversation(page).getByText(`${question} 8 am start`)).toBeVisible();
  await more(page, question);
  await page.getByRole("menuitem", { name: "Edit message" }).click();
  await page.getByLabel("Edit message").fill(`${question} 7 am start`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(conversation(page).getByText(`${question} 7 am start`)).toBeVisible();
  await expect(conversation(page).getByText("· edited").last()).toBeVisible();

  // The scribe reacts and answers in a thread.
  await switchTo(page, SCRIBE);
  await page.goto("/chat");
  await page.getByRole("link", { name: /Main chat/ }).first().click();
  await expect(page.getByText(`${question} 7 am start`)).toBeVisible();
  await more(page, question);
  await page.getByRole("menuitem", { name: "React with 👍" }).click();
  const asked = page.locator(".group\\/msg").filter({ hasText: question }).last();
  await expect(asked.getByRole("button", { name: /You reacted with 👍/ })).toBeVisible();
  await more(page, question);
  await page.getByRole("menuitem", { name: "Reply in thread" }).click();
  const thread = page.getByRole("region", { name: "Thread", exact: true });
  await expect(thread.getByRole("heading", { name: "Thread" })).toBeVisible();
  await thread.getByLabel("Message", { exact: true }).fill("I can take it");
  await thread.getByRole("button", { name: "Send" }).click();
  await expect(thread.getByText("I can take it")).toBeVisible();
  await expect(thread.getByText("1 reply")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "thread-scribe");
  if (phone) await thread.getByRole("button", { name: "Back to the conversation" }).click();
  else await thread.getByRole("button", { name: "Close thread" }).click();
  await expect(asked.getByRole("button", { name: /1 reply/ })).toBeVisible();

  // The manager sees the reply count and the reaction, opens the thread from Threads, and answers.
  await switchTo(page, ADMIN);
  await page.goto("/chat/threads");
  await expect(page.getByRole("heading", { name: "Threads" })).toBeVisible();
  await expect(page.getByText("I can take it").first()).toBeVisible();
  await shot(page, "threads-view");
  await page.getByRole("region", { name: "Threads" }).getByRole("link", { name: new RegExp(question.replace("?", "\\?")) }).first().click();
  const panel = page.getByRole("region", { name: "Thread", exact: true });
  await expect(panel.getByText("I can take it")).toBeVisible();
  await panel.getByLabel("Message", { exact: true }).fill("Thanks, it's yours");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("2 replies")).toBeVisible();
  await expect(page.getByRole("button", { name: /reacted with 👍/ }).first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "thread-manager");
});
