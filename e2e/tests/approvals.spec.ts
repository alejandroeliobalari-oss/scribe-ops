/**
 * Round two WS9 (docs/adr/0033): the Approvals page (swipe, undo, bulk approve), the help
 * drawer, home screen shortcuts and the portal at the largest text size.
 */
import { expect, test } from "@playwright/test";
import { CHIEF, SCRIBE, expectAccessible, signIn } from "./helpers";

test("a chief scribe swipes, undoes, then bulk approves on the Approvals page", async ({ browser }) => {
  // Sam corrects the last past shift they can (time-card.spec uses the first one).
  const scribe = await (await browser.newContext()).newPage();
  await signIn(scribe, SCRIBE);
  await scribe.getByRole("link", { name: "Requests", exact: true }).click();
  await scribe.getByRole("link", { name: "Time card", exact: true }).click();
  // Recent shifts are rows (PRT10); show them all and pick the last one.
  const shifts = scribe.getByRole("group", { name: "Shift" });
  await expect(shifts.getByRole("radio").nth(1)).toBeAttached();
  const more = shifts.getByRole("button", { name: "Show all shifts" });
  if (await more.isVisible()) await more.click();
  await shifts.getByRole("radio").last().check();
  await scribe.getByLabel("Clocked out").fill("18:45");
  await scribe.getByLabel("What happened").selectOption("stayed_late");
  await scribe.getByRole("button", { name: "Send to chief scribe" }).click();
  await expect(scribe.getByText("Waiting for approval").first()).toBeVisible();

  const chief = await (await browser.newContext()).newPage();
  await signIn(chief, CHIEF);
  await chief.goto("/approvals");
  const row = chief.getByRole("listitem").filter({ hasText: "Sam Rivera corrected a time card" });
  await expect(row).toBeVisible();
  await expectAccessible(chief);

  // Swipe left to decline, then undo before it is sent.
  const box = (await row.boundingBox())!;
  await chief.mouse.move(box.x + box.width / 2, box.y + 20);
  await chief.mouse.down();
  await chief.mouse.move(box.x + box.width / 2 - 60, box.y + 22, { steps: 4 });
  await chief.mouse.move(box.x + box.width / 2 - 150, box.y + 22, { steps: 4 });
  await chief.mouse.up();
  await expect(chief.getByText(/Declining/)).toBeVisible();
  await chief.getByRole("button", { name: "Undo" }).click();
  await expect(row.getByRole("button", { name: "Deny: Sam Rivera" })).toBeVisible();

  // Tick it and approve in bulk.
  await row.getByRole("checkbox").check();
  await chief.getByRole("button", { name: /Approve 1/ }).click();
  await expect(chief.getByText(/Approved 1/)).toBeVisible();
  await expect(row).toHaveCount(0);

  // How this works.
  await chief.getByRole("button", { name: "How this works" }).click();
  await expect(chief.getByRole("heading", { name: "How Approvals works" })).toBeVisible();
  await chief.waitForTimeout(400); // let the drawer finish fading in before checking contrast
  await expectAccessible(chief);
});

test("the help drawer covers Coverage's Open shifts tab @phone", async ({ page }) => {
  await signIn(page, CHIEF);
  await page.goto("/open-shifts");
  await page.getByRole("button", { name: "How this works" }).click();
  await expect(page.getByRole("heading", { name: "How Coverage works" })).toBeVisible();
  await expect(page.getByText("Where did the Open shifts page go?")).toBeVisible();
});

test("the installed app offers Clock in, Pick up and Time off shortcuts", async ({ request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  const names = manifest.shortcuts.map((s: { short_name: string }) => s.short_name);
  expect(names).toEqual(expect.arrayContaining(["Clock in", "Pick up", "Time off"]));
});

test("the portal works at the largest phone text size @phone", async ({ page }) => {
  await signIn(page, SCRIBE);
  for (const path of ["/", "/open-shifts", "/time-off", "/time-card", "/me", "/chat", "/scribes"]) {
    await page.goto(path);
    // Android's largest font size roughly doubles the root text size.
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    const [wide, culprit] = await page.evaluate(() => {
      const W = document.documentElement.clientWidth;
      const over = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > W + 1 && !e.closest("nav"));
      const leaves = over.filter((e) => ![...e.children].some((c) => c.getBoundingClientRect().right > W + 1));
      const name = leaves.slice(0, 8).map((leaf) => `${leaf.tagName}.${String(leaf.className).slice(0, 80)} "${(leaf.textContent ?? "").trim().slice(0, 40)}" parent=${String(leaf.parentElement?.className).slice(0, 80)}`).join(" || ");
      return [document.documentElement.scrollWidth - W, name] as const;
    });
    expect(wide, `${path} scrolls sideways at large text (${culprit})`).toBeLessThanOrEqual(1);
  }
});
