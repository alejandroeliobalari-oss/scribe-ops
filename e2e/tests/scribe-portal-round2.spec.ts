/**
 * Scribe portal round two (docs/adr/0027): documents, provider tips, the pulse, the pay calendar,
 * work history, the Sunday email switch and feedback; then the managers' side.
 */
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, CHIEF, SCRIBE, expectAccessible, signIn } from "./helpers";

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};

test("a senior manager adds a document to the Document centre", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/scribe-portal");
  await expect(page.getByRole("heading", { name: "Scribe portal" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Add a document" }).click();
  await page.getByRole("button", { name: "Short page" }).click();
  await page.getByLabel("Title").fill("Clocking in with Workday");
  await page.getByLabel("Section", { exact: true }).selectOption("workday");
  await page.getByLabel("Text").fill("Open Workday on your phone, tap Time, then Check in. At the end of the shift, tap Check out.");
  await page.getByLabel("Pin to the top of its section").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Clocking in with Workday")).toBeVisible();
  await shot(page, "admin-documents");
});

// Desktop and phone share one seeded database, so each run signs in as its own Scribe: the pulse
// takes one answer per Scribe a month.
const scribeFor = (project: string) => (project === "phone" ? "drew.nguyen@scribeamerica.com" : SCRIBE);

test("a scribe uses the round-two portal @phone", async ({ page }) => {
  await signIn(page, scribeFor(test.info().project.name));
  // Monthly pulse on the schedule page.
  const pulse = page.getByRole("group", { name: /feeling about work/i });
  await expect(pulse).toBeVisible();
  await expectAccessible(page);
  await shot(page, "portal-pulse");
  await pulse.getByRole("button", { name: /4\s*Good/ }).click();
  await expect(page.getByText(/your answer is anonymous/i)).toBeVisible();

  // Feedback from Me > Help (PRT2: it left the header).
  await page.getByRole("link", { name: "Me", exact: true }).click();
  await page.getByRole("button", { name: "Send feedback" }).click();
  await page.getByRole("button", { name: "Something's wrong" }).click();
  await page.getByLabel("What's on your mind?").fill("The calendar link button is hard to find.");
  // Axe reads the chosen kind's hover colour while the pointer still rests on it; move the pointer away.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  await expectAccessible(page);
  await shot(page, "portal-feedback");
  await page.getByRole("dialog").getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Feedback sent. Thank you.")).toBeVisible();

  // Pay calendar on Time card, under Requests.
  await page.getByRole("link", { name: "Requests", exact: true }).click();
  await page.getByRole("link", { name: "Time card", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Pay calendar" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Payday" })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "portal-pay-calendar");

  // Me: a provider tip, the Sunday email, work history, documents.
  await page.getByRole("link", { name: "Me", exact: true }).click();
  await page.getByRole("button", { name: /^Add tip for/ }).first().click();
  await page.getByLabel(/your tip for the next scribe/i).fill("Likes the HPI in short bullets and reviews notes at lunch.");
  await page.getByRole("button", { name: "Save tip" }).click();
  await expect(page.getByText("Likes the HPI in short bullets")).toBeVisible();
  const weekly = page.getByRole("switch", { name: /Sunday schedule email/ });
  await expect(weekly).toHaveAttribute("aria-checked", "true");
  await weekly.click();
  await expect(weekly).toHaveAttribute("aria-checked", "false");
  // Axe counts a field half-hidden under the sticky portal header as too small to tap; check the page from the top.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectAccessible(page);
  await shot(page, "portal-me");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download (CSV)" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  await expect(page.getByText(/^Downloaded:/)).toBeVisible();

  await page.getByRole("link", { name: "Documents" }).click();
  await expect(page.getByRole("heading", { name: "Documents" })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("link", { name: /Clocking in with Workday/ }).click();
  await expect(page.getByText("tap Time, then Check in")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "portal-document");
});

test("a chief scribe hides a tip and reads the pulse", async ({ page }) => {
  await signIn(page, CHIEF);
  await page.goto("/scribe-portal");
  await page.getByRole("tab", { name: "Provider tips" }).click();
  await expect(page.getByText("Likes the HPI in short bullets")).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Hide" }).first().click();
  await expect(page.getByText(/^Hidden by/)).toBeVisible();
  await shot(page, "admin-tips");
  await page.getByRole("tab", { name: "Pulse" }).click();
  await expect(page.getByRole("rowheader", { name: "Everyone" })).toBeVisible();
  await expect(page.getByText(/Hidden until \d+ answers/).first()).toBeVisible();
  await expectAccessible(page);
  await shot(page, "admin-pulse");
});

test("feedback lands in Tasks for senior roles", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/tasks");
  await expect(page.getByText(/Portal feedback \(something's wrong\)/).first()).toBeVisible();
});
