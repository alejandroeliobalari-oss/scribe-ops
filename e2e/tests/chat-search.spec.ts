import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, closeWhatsNew, expectAccessible, signIn } from "./helpers";

/** Chat B3 (docs/adr/0062): message search in Chat and the command bar. Screenshots go to SHOTS when set. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png` });
};

const postTo = (page: Page, kind: string, bodies: string[]) =>
  page.evaluate(
    async ({ kind, bodies }) => {
      const list = (await (await fetch("/api/chat/channels", { credentials: "include" })).json()) as { id: string; kind: string }[];
      const ch = list.find((c) => c.kind === kind)!;
      for (const body of bodies) {
        const r = await fetch(`/api/chat/channels/${ch.id}/messages`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ body }) });
        if (r.status !== 201) return r.status;
      }
      return 201;
    },
    { kind, bodies },
  );

test("finds a message and opens the chat right there @phone", async ({ page }) => {
  const tag = test.info().project.name;
  await signIn(page, ADMIN);
  // An old message far up the chat, then enough newer ones that it isn't loaded on opening.
  expect(await postTo(page, "everyone", [`Garage code for the ${tag} lot is on the board`, ...Array.from({ length: 60 }, (_, i) => `Filler ${tag} ${i}`)])).toBe(201);

  await page.context().clearCookies();
  await signIn(page, SCRIBE);
  await page.goto("/chat");
  await closeWhatsNew(page);
  await page.getByRole("link", { name: "Search messages" }).first().click();
  const box = page.getByRole("searchbox", { name: "Search messages" });
  await box.fill(`garag in:#main-chat`);
  const hit = page.getByRole("link", { name: new RegExp(`Garage code for the ${tag} lot`) });
  await expect(hit).toBeVisible();
  await expect(hit.locator("mark")).toHaveText("Garage");
  await expectAccessible(page);
  await shot(page, "chat-search-results");

  await hit.click();
  const found = page.locator("[data-found]");
  await expect(found).toContainText(`Garage code for the ${tag} lot`);
  await expect(found).toBeInViewport();
  await shot(page, "chat-search-opened");
  // Older than what's loaded: Jump to latest goes back to the newest messages.
  await page.getByRole("button", { name: "Jump to latest" }).click();
  // Exact: "Filler … 5" next to its time ("9:18 PM") also reads as "Filler … 59…" between 9 and 10.
  await expect(page.getByText(`Filler ${tag} 59`, { exact: true })).toBeVisible();

  // Nothing found, and a chat name that doesn't exist, say so.
  await page.goto("/chat?q=zebra%20crossing");
  await expect(page.getByText("No messages found")).toBeVisible();
  await page.goto("/chat?q=in%3A%23nowhere%20hello");
  await expect(page.getByText("No chat by that name")).toBeVisible();
});

test("command bar jumps to chats and finds messages", async ({ page }) => {
  await signIn(page, ADMIN);
  expect(await postTo(page, "everyone", ["Who can swap a Thursday shift with me?"])).toBe(201);
  await page.goto("/");
  // Cmd+K only works once the shell has loaded. The old What's new wait used to give it that time.
  await expect(page.getByRole("button", { name: /^Search/ }).first()).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const box = page.getByRole("combobox", { name: /Search Roster/ });
  await box.fill("main");
  await expect(page.getByRole("option", { name: /#Main chat/ })).toBeVisible();
  await box.fill("thursday swap");
  const msg = page.getByRole("option", { name: /Who can swap a Thursday shift/ });
  await expect(msg).toBeVisible();
  await expect(page.getByRole("option", { name: /message results for “thursday swap”|Search messages for “thursday swap”/ })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "cmdk-messages");
  await msg.click();
  await expect(page).toHaveURL(/\/chat\/[^?]+\?at=\d+/);
  await expect(page.locator("[data-found]")).toContainText("Who can swap a Thursday shift");
});
