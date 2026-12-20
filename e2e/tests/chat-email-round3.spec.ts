import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, closeWhatsNew, expectAccessible, signIn } from "./helpers";

/** UI round 3, W7: chat, broadcasts, templates and meetings. Screenshots go to SHOTS when set. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png` });
};

const postTo = (page: Page, kind: string, body: string) =>
  page.evaluate(
    async ({ kind, body }) => {
      const list = (await (await fetch("/api/chat/channels", { credentials: "include" })).json()) as { id: string; kind: string }[];
      const ch = list.find((c) => c.kind === kind)!;
      const r = await fetch(`/api/chat/channels/${ch.id}/messages`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ body }) });
      return r.status;
    },
    { kind, body },
  );

test("chat keeps the composer above the phone keyboard and shows unread first @phone", async ({ page }) => {
  const phone = test.info().project.name === "phone";
  await signIn(page, ADMIN);
  expect(await postTo(page, "announcements", `Round 3 check (${test.info().project.name}): parking is free this week.`)).toBe(201);

  // The scribe sees Announcements first, under Unread, in bold with a count.
  await page.context().clearCookies();
  await signIn(page, SCRIBE);
  await page.goto("/chat");
  await closeWhatsNew(page);
  const nav = page.getByRole("navigation", { name: "Conversations" });
  await expect(nav.getByText("Unread", { exact: true })).toBeVisible();
  const announcements = nav.getByRole("link", { name: /Announcements/ });
  await expect(announcements.getByLabel(/\d+ unread/)).toBeVisible();
  // Threads and Mentions sit above every chat (docs/adr/0061); the first chat is Announcements.
  await expect(nav.getByRole("link").filter({ hasNotText: /^(Threads|Mentions)/ }).first()).toHaveText(/Announcements/);
  await expectAccessible(page);
  await shot(page, "w7-chat-list");

  // A conversation fills the screen; one note about patient information, above the composer.
  await nav.getByRole("link", { name: /Main chat/ }).click();
  const conversation = page.getByRole("region", { name: "Main chat" });
  await expect(conversation.getByText("No patient information in chat.")).toBeVisible();
  await expect(page.getByText("Never share patient information in chat.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Share a shift" })).toBeVisible();
  await expectAccessible(page);

  if (phone) {
    // The Android keyboard takes the bottom half: the composer moves up with the visible area,
    // and nothing from the app's tab bar sits over it.
    await page.getByLabel("Message", { exact: true }).click();
    await page.setViewportSize({ width: 412, height: 460 });
    const send = page.getByRole("button", { name: "Send" });
    await expect(send).toBeInViewport();
    const box = (await send.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(460);
    const onTop = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest("section"), { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    expect(onTop).toBe(true);
    await shot(page, "w7-chat-keyboard");
    await page.setViewportSize({ width: 412, height: 915 });
  }
  await page.getByLabel("Message", { exact: true }).fill("On my way.");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(conversation.getByText("On my way.").last()).toBeVisible();
  await shot(page, "w7-chat-conversation");
});

test("broadcasts preview a notice on a phone and track who read it", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/messages");
  await expect(page.getByRole("heading", { name: "Broadcasts", level: 1 })).toBeVisible();
  await expect(page.getByText("Chat, notice, email or reminder: which one to use")).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("button", { name: "New notice" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Title").fill("Badge photos on Friday");
  await dialog.getByLabel("Notice").fill("Bring your badge to North Clinic on Friday for a new photo.");
  await dialog.getByRole("button", { name: "Preview" }).click();
  await expect(dialog.getByRole("figure", { name: "Preview on a scribe's phone" })).toContainText("Bring your badge");
  await expectAccessible(page);
  await shot(page, "w7-notice-preview");
  await dialog.getByRole("button", { name: "Send notice" }).click();
  await expect(page.getByRole("progressbar").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /0 of \d+ acknowledged/ }).first()).toBeVisible();
  await shot(page, "w7-broadcasts");

  await page.getByRole("tab", { name: /Delivery/ }).click();
  await expectAccessible(page);
});

test("templates show details as chips, a real preview and how often each went out", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/templates#templates");
  await expect(page.getByRole("button", { name: /Provider notice: scribe changed/ })).toContainText(/On|Off/);
  await expect(page.getByRole("button", { name: /Provider notice: scribe changed/ })).toContainText(/Not sent yet|Last sent/);
  const body = page.getByRole("textbox", { name: "Body" });
  await expect(body.locator("[data-key='provider.name']").first()).toHaveText("Provider name");
  await expect(body).not.toContainText("{{");
  await body.click();
  await page.getByRole("button", { name: "Site name" }).click();
  await expect(body.locator("[data-key='site.name']")).toHaveCount(2);
  await expect(page.getByLabel("Fill in from")).toBeVisible();
  await expect(page.getByText(/^To Dr\. /)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "w7-templates");

  await page.goto("/meetings");
  await expectAccessible(page);
});
