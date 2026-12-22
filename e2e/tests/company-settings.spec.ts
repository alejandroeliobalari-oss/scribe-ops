import { expect, test, type Page } from "@playwright/test";
import { ADMIN, SCRIBE, expectAccessible, signIn } from "./helpers";

/** Multi-company M6 (docs/adr/0073): name, logo, sign-in rule and numbers in Settings > Company. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${test.info().project.name}.png`, fullPage: true });
};
const send = (page: Page, method: string, path: string, body?: unknown) =>
  page.evaluate(([m, p, b]) => fetch(p!, { method: m!, headers: { "content-type": "application/json" }, body: b, credentials: "include" }).then((r) => r.json()), [method, path, body === undefined ? undefined : JSON.stringify(body)] as const);

/** A wide PNG logo drawn in the browser, larger than Roster keeps. */
const logoFile = async (page: Page) => {
  const url = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1200;
    c.height = 300;
    const g = c.getContext("2d")!;
    g.fillStyle = "#1b3a6b";
    g.beginPath();
    g.arc(150, 150, 120, 0, 7);
    g.fill();
    g.font = "bold 170px sans-serif";
    g.fillText("Northside", 320, 210);
    return c.toDataURL("image/png");
  });
  return { name: "logo.png", mimeType: "image/png", buffer: Buffer.from(url.split(",")[1]!, "base64") };
};

test.describe("company settings", () => {
  let before: { name: string; senderName: string | null };

  test("name, logo and sign-in rule save and show across the app @phone", async ({ page }) => {
    await signIn(page, ADMIN);
    before = await send(page, "GET", "/api/company");
    await page.goto("/settings?page=company");
    await expect(page.getByText("Messaging numbers")).toBeVisible();
    await expectAccessible(page);

    // Name and sender name.
    await page.getByLabel("Company name").fill("");
    await page.getByRole("button", { name: "Save details" }).click();
    await expect(page.getByText("Enter your company's name.")).toBeVisible();
    await page.getByLabel("Company name").fill("Northside Scribes");
    await page.getByLabel(/Notice sender name/).fill("Northside Scheduling");
    await page.getByRole("button", { name: "Save details" }).click();
    await expect(page.getByText("Company details saved.")).toBeVisible();

    // Logo: resized, then shown here and at the top of the app.
    await page.locator("#company-logo input[type=file]").setInputFiles(await logoFile(page));
    await expect(page.getByText("Logo saved.")).toBeVisible();
    const preview = page.getByAltText("Northside Scribes logo");
    await expect(preview).toBeVisible();
    expect(await preview.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([480, 120]);
    if (test.info().project.name === "desktop") await expect(page.getByRole("img", { name: "Northside Scribes", exact: true })).toBeVisible();

    // Sign-in rule: can't lock yourself out; names who else would be.
    const rule = page.getByLabel(/Allowed email domains/);
    await rule.fill("nope");
    await page.getByRole("button", { name: "Save sign-in rule" }).click();
    await expect(page.getByText("Enter domains like yourcompany.com.")).toBeVisible();
    await rule.fill("northside.example");
    await page.getByRole("button", { name: "Save sign-in rule" }).click();
    await expect(page.getByText(/this rule would lock you out/)).toBeVisible();
    await rule.fill("scribeamerica.com");
    await page.getByRole("button", { name: "Save sign-in rule" }).click();
    await expect(page.getByText("Only scribeamerica.com can sign in now.").or(page.getByRole("alertdialog"))).toBeVisible();
    if (await page.getByRole("alertdialog").isVisible()) await page.getByRole("button", { name: "Save and lock them out" }).click();
    await expect(page.getByText("Only scribeamerica.com can sign in now.")).toBeVisible();
    await expectAccessible(page);
    await shot(page, "settings-company");
    if (process.env.SHOTS) {
      await page.emulateMedia({ colorScheme: "dark" });
      await page.reload();
      await expect(preview).toBeVisible();
      await shot(page, "settings-company-dark");
      await page.emulateMedia({ colorScheme: "light" });
    }
  });

  test("scribes see the company's logo in their portal @phone", async ({ page }) => {
    await signIn(page, ADMIN);
    before = await send(page, "GET", "/api/company");
    const { buffer } = await logoFile(page);
    await send(page, "PUT", "/api/company/logo", { dataUrl: `data:image/png;base64,${buffer.toString("base64")}` });
    await page.context().clearCookies();
    await signIn(page, SCRIBE);
    await page.goto("/");
    await expect(page.getByRole("banner").getByRole("img", { name: before.name })).toBeVisible();
    await expectAccessible(page);
    await shot(page, "portal-logo");
  });

  // Back to the seed's company, pass or fail, for the rest of the suite.
  test.afterEach(async ({ page }) => {
    await page.context().clearCookies();
    await signIn(page, ADMIN);
    await send(page, "PUT", "/api/company", { name: before.name, senderName: before.senderName });
    await send(page, "DELETE", "/api/company/logo");
    await send(page, "PUT", "/api/company/sign-in-rule", { domains: [] });
  });
});
