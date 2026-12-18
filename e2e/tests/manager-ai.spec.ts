import { expect, test } from "@playwright/test";
import { ADMIN, CHIEF, expectAccessible, signIn } from "./helpers";

/** Round two workstream 7 (docs/adr/0031): Today page, Ask Roster, mentions, Explain this shift, rule templates. */
const shot = async (page: import("@playwright/test").Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test("Today page answers a question and can be the start page @phone", async ({ page }) => {
  await signIn(page, CHIEF);
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  // TDY1: cards with something in them at full size, the rest named in one All clear row.
  await expect(page.getByRole("heading", { name: "All clear", level: 2 })).toBeVisible();
  const names = ["Call-outs today", "Not clocked in", "Open in the next 48 hours", "Waiting for approval", "Waiting over 2 days", "Day notes and ops log", "Unusual patterns", "Mentions"];
  for (const h of names) {
    const card = page.getByRole("heading", { name: h, level: 2 });
    const clear = page.getByRole("list", { name: "Nothing waiting" }).getByText(h, { exact: true });
    await expect(card.or(clear)).toBeVisible();
  }
  await expectAccessible(page);
  await shot(page, "today");

  // Ask Roster: an example question gets a computed answer (the keyword reading when the AI isn't reachable).
  await page.getByRole("button", { name: "Examples" }).click();
  await page.getByRole("menuitem", { name: "What's open tomorrow?" }).click();
  await expect(page.getByText(/^Open shifts · tomorrow/)).toBeVisible();
  await expect(page.getByText(/open shifts? tomorrow\.|No open shifts tomorrow\./i).first()).toBeVisible();
  await page.getByLabel("Ask Roster a question").fill("Who is working today?");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByText(/^Who is working · today/)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "today-ask");

  // Start page (the switch lives in the account menu now): Roster opens on Today, once per visit.
  const setStart = (startPage: string) =>
    page.evaluate(async (sp) => (await fetch("/api/ai/start-page", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ startPage: sp }) })).status, startPage);
  expect(await setStart("today")).toBe(200);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto("/");
  await expect(page).toHaveURL(/\/today$/);
  expect(await setStart("calendar")).toBe(200);
});

test("Mention a manager in a task; it shows on their Today page", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/tasks");
  await page.getByPlaceholder(/Add a task/).fill("Check Friday coverage");
  const details = page.getByLabel("Details (optional)");
  await details.click();
  await details.pressSequentially("Can you look, @Demo C");
  const picker = page.getByRole("listbox", { name: "Mention a manager" });
  await expect(picker).toBeVisible();
  await expectAccessible(page);
  await shot(page, "task-mention");
  await picker.getByRole("option", { name: "@Demo Chief Scribe" }).click();
  await expect(details).toHaveValue("Can you look, @Demo Chief Scribe ");
  await page.getByRole("button", { name: "Add task" }).click();
  await expect(page.getByText("Task added")).toBeVisible();

  await page.context().clearCookies();
  await signIn(page, CHIEF);
  await page.goto("/today");
  const mentions = page.getByRole("list", { name: "Mentions" });
  await expect(mentions.getByRole("link", { name: "Demo Senior Chief · Task" })).toBeVisible();
  // The chief can see the Task they were mentioned in.
  await mentions.getByRole("link", { name: "Demo Senior Chief · Task" }).click();
  await expect(page.getByText("Check Friday coverage")).toBeVisible();
});

test("Explain this shift, and add a ready-made rule", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/calendar");
  await page.locator("[data-shift-id]").first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Explain this shift" }).click();
  const story = dialog.getByRole("region", { name: "What happened to this shift" });
  await expect(story.getByRole("list", { name: "Events" })).toBeVisible();
  await expect(story.getByText(/Roster created it/)).toBeVisible();
  await expectAccessible(page);
  await shot(page, "explain-shift");
  await page.keyboard.press("Escape");

  await page.goto("/settings?page=automation");
  const templates = page.getByRole("list", { name: "Ready-made templates" });
  await templates.getByRole("button", { name: "Add ready-made rule: Chase missed clock-ins" }).click();
  const rules = page.getByRole("list", { name: "Rules" });
  await expect(rules.getByText("When a scribe hasn't clocked in to a shift that started, notify their Chief Scribe.")).toBeVisible();
  await expect(templates.getByRole("button", { name: "Add ready-made rule: Chase missed clock-ins" })).toHaveCount(0);
  // Let the "rule added" toast finish fading in, so the contrast check sees its final colours.
  await page.locator("[data-tone]").evaluateAll((els) => Promise.all(els.flatMap((e) => e.getAnimations()).map((a) => a.finished)));
  await expectAccessible(page);
  await rules
    .getByRole("listitem")
    .filter({ hasText: "hasn't clocked in" })
    .getByRole("button", { name: /^Remove/ })
    .click();
});
