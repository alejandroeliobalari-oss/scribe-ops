import { expect, test } from "@playwright/test";
import { ADMIN, CHIEF, expectAccessible, signIn } from "./helpers";

/** Task rules (docs/adr/0037): your own rules that add tasks from email or events. */
test("Make, test, change and delete your own task rule @phone", async ({ page }) => {
  await signIn(page, CHIEF);
  await page.goto("/tasks");
  await page.getByRole("link", { name: "Task rules" }).click();
  await expect(page.getByRole("heading", { name: "Task rules" })).toBeVisible();
  await expect(page.getByText("Email rules need your Gmail.")).toBeVisible();
  await expectAccessible(page);

  // Start from an example and change it.
  await page.getByRole("button", { name: "Use example: A scribe emails about being sick" }).click();
  const dialog = page.getByRole("dialog", { name: "New rule" });
  await expect(dialog.getByLabel("Name")).toHaveValue("Scribe out sick");
  await dialog.getByLabel("From").selectOption("scribes");
  await dialog.getByRole("combobox", { name: "Scribes" }).fill("Sam");
  await page.getByRole("option", { name: "Sam Rivera" }).click();
  await expect(dialog.getByRole("list", { name: "Chosen scribes" })).toContainText("Sam Rivera");
  await dialog.getByLabel("Skip if it has").fill("feeling better");
  await expect(dialog.getByRole("checkbox", { name: /One task per conversation/ })).toBeChecked();
  await dialog.getByRole("checkbox", { name: "Let AI decide" }).check();
  await expect(dialog.getByLabel("Which emails, in your words")).toBeVisible();
  await dialog.getByRole("checkbox", { name: "Let AI decide" }).uncheck();
  await expectAccessible(page);

  // Testing needs an inbox; nothing is added.
  await dialog.getByRole("button", { name: "Test rule" }).click();
  await expect(dialog.getByText("Connect your Gmail first, then test again.")).toBeVisible();
  await dialog.getByRole("button", { name: "Save" }).click();
  const rules = page.getByRole("list", { name: "Your rules" });
  await expect(rules).toContainText("When an email from Sam Rivera arrives with “sick” or “call out”");
  await expect(rules).toContainText("No tasks yet");

  // An event rule, then switch it off.
  await page.getByRole("button", { name: "New rule" }).click();
  const next = page.getByRole("dialog", { name: "New rule" });
  await next.getByLabel("Name").fill("Call-outs");
  await next.getByLabel("When").selectOption("call_out");
  await expect(next.getByLabel("Title")).toHaveValue("Follow up: {event}");
  await next.getByLabel("Due").selectOption("0");
  await next.getByRole("button", { name: "Save" }).click();
  await expect(rules).toContainText("When a scribe calls out, add a task due the same day.");
  await page.getByRole("switch", { name: "Turn off Call-outs" }).click();
  await expect(page.getByRole("switch", { name: "Turn on Call-outs" })).toBeVisible();

  // Order: rules run top to bottom. Recent activity starts empty.
  await page.getByRole("button", { name: "Move Call-outs up" }).click();
  // Other runs may have left rules above; the one made just before now sits last.
  await expect(rules.getByRole("listitem").last()).toContainText("Scribe out sick");
  await page.getByRole("button", { name: "Show recent activity for Call-outs" }).click();
  await expect(rules.getByText("Nothing yet.")).toBeVisible();
  await expectAccessible(page);

  // Edit, then delete.
  await page.getByRole("button", { name: "Edit Call-outs" }).click();
  const edit = page.getByRole("dialog", { name: "Edit rule" });
  await edit.getByLabel("Name").fill("Every call-out");
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(rules).toContainText("Every call-out");
  await page.getByRole("button", { name: "Delete Every call-out" }).click();
  await page.getByRole("button", { name: "Delete rule" }).click();
  await expect(rules).not.toContainText("Every call-out");
});

test("Your rules are yours, and your Gmail is in Settings", async ({ page }) => {
  await signIn(page, ADMIN);
  await page.goto("/tasks/rules");
  await expect(page.getByText("No rules yet")).toBeVisible();
  // One switch lets AI watch the inbox and chat; each shows up as a rule, after your own.
  const watch = page.getByRole("switch", { name: "AI watches my inbox and chat", exact: true });
  await watch.click();
  const yours = page.getByRole("list", { name: "Your rules" });
  await expect(yours).toContainText("AI reads email from scribes, providers and leadership");
  await expect(yours).toContainText("AI reads direct messages to you and chat messages that @mention you");
  // A box turns chat off on its own.
  await page.getByRole("checkbox", { name: /^Chat/ }).uncheck();
  await expect(page.getByRole("checkbox", { name: /^Chat/ })).not.toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Email" })).toBeChecked();
  await watch.click();
  await expect(watch).not.toBeChecked();
  await page.goto("/settings?page=you");
  const card = page.locator("[data-slot=card]").filter({ hasText: "Your Gmail" });
  await expect(card.getByRole("link", { name: "Connect Gmail" })).toHaveAttribute("href", /\/api\/task-rules\/google\/connect$/);
  await expectAccessible(page);
});
