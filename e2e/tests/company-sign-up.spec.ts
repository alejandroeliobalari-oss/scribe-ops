/**
 * Starting a company (multi-company M4, docs/adr/0072): from "Start Roster for your team" to the
 * first published shift, once for a company with clients and once for one that schedules its own
 * locations, with ScribeAmerica's seed company alongside and nothing crossing between them.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ADMIN, closeTour, expectAccessible, signIn } from "./helpers";

const shot = async (page: Page, name: string, fullPage = false) => {
  if (!process.env.SHOTS) return;
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: `${process.env.SHOTS}/${test.info().project.name}-${name}.png`, fullPage });
};

const getJson = <T,>(page: Page, path: string) => page.evaluate(async (p) => (await fetch(p)).json(), path) as Promise<T>;

/** Google can't run here: the page's local stand-in takes its place, then the real form. */
async function startCompany(page: Page, c: { email: string; name: string; slug: string }) {
  await page.goto("/start");
  await expect(page.getByRole("heading", { name: "Start Roster for your team" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue with Google" })).toHaveAttribute("href", /\/auth\/google\/login\?for=start$/);
  await expectAccessible(page);
  await shot(page, "1-start");
  await page.getByLabel("Dev sign-up (local only)").fill(c.email);
  await page.getByRole("button", { name: "Continue as this email" }).click();
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();
  // Nothing filled in: the first field says what's missing.
  await page.getByRole("button", { name: "Start your company" }).click();
  await expect(page.getByText("Enter your company's name.")).toBeVisible();
  await expect(page.getByLabel("Company name")).toBeFocused();
  await page.getByLabel("Company name").fill(c.name);
  // The address follows the name, and says whether it's free.
  await expect(page.getByLabel("Company address")).toHaveValue(c.slug);
  await expect(page.getByText("That address is free.")).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Time zone" })).toHaveValue(/Pacific time/);
}

/** New names every try, so a retry on the same database can start its company again. */
const tagFor = (project: string) => `${project}-${Date.now().toString(36).slice(-5)}`;

const setup = (page: Page) => page.getByRole("region", { name: "Set up your company" });
const step = (page: Page, name: string | RegExp) => setup(page).getByRole("button", { name });

/** Today, with the setup card there. */
async function toSetup(page: Page, progress: string) {
  await page.goto("/today");
  await expect(setup(page).getByText(progress)).toBeVisible();
}

async function addSite(page: Page, name: string) {
  await expect(page.getByRole("region", { name: "Setup", exact: true })).toContainText("step 5 of 8");
  await page.getByRole("button", { name: "Add site" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add site" });
  await dialog.getByLabel("Site name").fill(name);
  await dialog.getByRole("button", { name: "Add site" }).click();
  // The strip above the page ticks while they work.
  await expect(page.getByRole("region", { name: "Setup", exact: true })).toContainText("step 5 of 8, done");
}

/** The first shift, through the form, then the worker sees it in the portal. */
async function firstShift(page: Page, browser: Browser, c: { site: string; worker: string; workerEmail: string; provider: string }) {
  const ids = await page.evaluate(async (c) => {
    const post = async (path: string, body: unknown) => {
      const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) throw new Error(`${path} ${r.status} ${await r.text()}`);
      return r.json() as Promise<{ id: string }>;
    };
    const sites = (await (await fetch("/api/sites")).json()) as { id: string; name: string }[];
    const siteId = sites.find((s) => s.name === c.site)!.id;
    const scribe = await post("/api/directory/scribes", { name: c.worker, workEmail: c.workerEmail });
    const provider = await post("/api/directory/providers", { name: c.provider, siteIds: [siteId] });
    return { siteId, scribeId: scribe.id, providerId: provider.id };
  }, c);
  await page.goto("/");
  await page.getByRole("button", { name: "Add shift" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New shift" });
  await dialog.getByLabel("Provider", { exact: true }).selectOption(ids.providerId);
  await dialog.getByLabel("Site", { exact: true }).selectOption(ids.siteId);
  const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  await dialog.getByLabel("Date", { exact: true }).fill(day);
  await dialog.getByLabel("Start").fill("09:00");
  await dialog.getByLabel("End").fill("15:00");
  await dialog.getByLabel(/^(Scribe|Medical assistant)$/).selectOption(ids.scribeId);
  await dialog.getByRole("button", { name: "Add shift" }).click();
  await expect(dialog).toBeHidden();

  const worker = await (await browser.newContext({ timezoneId: "America/Los_Angeles" })).newPage();
  await signIn(worker, c.workerEmail);
  await closeTour(worker);
  await expect(worker.getByText(c.provider).first()).toBeVisible();
  await worker.context().close();
}

/** Neither company can see anything of the other's. */
async function nothingCrosses(page: Page, browser: Browser, theirs: { site: string; worker: string }) {
  const seed = await (await browser.newContext()).newPage();
  await signIn(seed, ADMIN);
  const read = async (p: Page) => ({
    text: JSON.stringify(await Promise.all(["/api/sites", "/api/directory/scribes", "/api/directory/providers", "/api/structure", "/api/me"].map((x) => getJson(p, x)))),
    sites: await getJson<{ name: string }[]>(p, "/api/sites"),
    scribes: await getJson<{ name: string }[]>(p, "/api/directory/scribes"),
  });
  const [mine, seeds] = [await read(page), await read(seed)];
  expect(seeds.text).not.toContain(theirs.site);
  expect(seeds.text).not.toContain(theirs.worker);
  expect(seeds.sites.length).toBeGreaterThan(0);
  for (const s of [...seeds.sites, ...seeds.scribes]) expect(mine.text).not.toContain(`"${s.name}"`);
  // ScribeAmerica has no setup, and its Today is as it was.
  await seed.goto("/today");
  await expect(seed.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  await expect(setup(seed)).toHaveCount(0);
  await seed.context().close();
}

test.use({ timezoneId: "America/Los_Angeles" });

test("a company with clients goes from sign-up to its first published shift @phone", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const tag = tagFor(info.project.name);
  const c = { email: `owner-${tag}@cleanco.example`, name: `Harbor ${tag}`, slug: `harbor-${tag}` };
  await startCompany(page, c);
  // An address someone has offers a free one.
  await page.getByLabel("Company address").fill("org-demo");
  await expect(page.getByText("Another company has that address.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Use org-demo-\d instead$/ })).toBeVisible();
  await page.getByLabel("Company address").fill(c.slug);
  await expect(page.getByText("That address is free.")).toBeVisible();
  await expectAccessible(page);
  await shot(page, "2-company", true);
  await page.getByRole("button", { name: "Start your company" }).click();

  await expect(page).toHaveURL(/\/today$/);
  await expect(setup(page).getByText("0 of 8 done")).toBeVisible();
  await expect(step(page, /logo/)).toHaveAttribute("aria-expanded", "true");
  await expectAccessible(page);
  await shot(page, "3-setup");

  // Skipping moves on to the next step.
  await setup(page).getByRole("button", { name: "Skip for now" }).click();
  await expect(step(page, "Who do you schedule staff for?")).toHaveAttribute("aria-expanded", "true");
  await setup(page).getByText("Other businesses", { exact: true }).click();
  await shot(page, "4-who");
  await setup(page).getByRole("button", { name: "Save answer" }).click();
  await expect(step(page, "Choose a starter kit")).toHaveAttribute("aria-expanded", "true");

  // Medical scribes changes no words, and can still be the answer.
  await setup(page).getByText("Medical scribes", { exact: true }).click();
  await shot(page, "5-kit");
  await setup(page).getByRole("button", { name: "See what it changes" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Apply Medical scribes" }).click();
  await expect(setup(page).getByText("2 of 8 done, 1 skipped")).toBeVisible();
  await expect(step(page, "Build your structure")).toHaveAttribute("aria-expanded", "true");
  expect((await getJson<{ noClients?: boolean }>(page, "/api/me")).noClients).toBeUndefined();

  // Empty pages point back to the step that fills them.
  await page.goto("/sites");
  await expect(page.getByText("No sites yet")).toBeVisible();
  await shot(page, "6-empty-sites");
  await addSite(page, `Harbor Clinic ${tag}`);
  await shot(page, "7-strip-done");
  await page.goto("/scribes");
  await page.getByRole("link", { name: "Back to setup" }).last().click();
  await expect(step(page, "Import your scribes")).toHaveAttribute("aria-expanded", "true");

  const who = { site: `Harbor Clinic ${tag}`, worker: `Wanda ${tag}`, workerEmail: `wanda-${tag}@cleanco.example`, provider: `Dr. Harbor ${tag}` };
  await firstShift(page, browser, who);
  await nothingCrosses(page, browser, who);

  // Put the list away, change their mind, then bring it back from Settings.
  await toSetup(page, "4 of 8 done, 1 skipped");
  await setup(page).getByRole("button", { name: "Skip the rest" }).click();
  await expect(setup(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(setup(page)).toBeVisible();
  await setup(page).getByRole("button", { name: "Skip the rest" }).click();
  await expect(setup(page)).toHaveCount(0);
  await page.goto("/settings?page=company");
  await page.getByRole("button", { name: "Open setup again" }).click();
  await expect(setup(page).getByText("4 of 8 done, 1 skipped")).toBeVisible();

  // The same email can't start a second company.
  await page.goto("/start");
  await page.getByLabel("Dev sign-up (local only)").fill(c.email);
  await page.getByRole("button", { name: "Continue as this email" }).click();
  await expect(page.getByRole("heading", { name: "You're already on Roster" })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "8-already");
});

test("an in-house company goes from sign-up to its first published shift, with its own words @phone", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const tag = tagFor(info.project.name);
  const c = { email: `owner-${tag}@floatpool.example`, name: `Northside ${tag}`, slug: `northside-${tag}` };
  await startCompany(page, c);
  await page.getByRole("button", { name: "Start your company" }).click();
  await expect(setup(page).getByText("0 of 8 done")).toBeVisible();

  await step(page, "Who do you schedule staff for?").click();
  await setup(page).getByText("Our own locations", { exact: true }).click();
  await setup(page).getByRole("button", { name: "Save answer" }).click();
  await expect(setup(page).getByText("1 of 8 done")).toBeVisible();
  await step(page, "Choose a starter kit").click();
  await setup(page).getByText("Medical assistants", { exact: true }).click();
  await setup(page).getByRole("button", { name: "See what it changes" }).click();
  await shot(page, "9-kit-preview");
  await page.getByRole("dialog").getByRole("button", { name: "Apply Medical assistants" }).click();
  await expect(setup(page).getByText("2 of 8 done")).toBeVisible();
  // The rest of the list now speaks the company's words, and there are no client pages.
  await expect(step(page, "Import your medical assistants")).toBeVisible();
  expect((await getJson<{ noClients?: boolean }>(page, "/api/me")).noClients).toBe(true);
  await page.goto("/clients");
  await expect(page).toHaveURL(/\/organization$/);

  await page.goto("/sites");
  await addSite(page, `Northside Ward ${tag}`);
  const who = { site: `Northside Ward ${tag}`, worker: `Milo ${tag}`, workerEmail: `milo-${tag}@floatpool.example`, provider: `Dr. North ${tag}` };
  await firstShift(page, browser, who);
  await nothingCrosses(page, browser, who);

  // Every step done or skipped: the card says so, and goes away for good.
  await toSetup(page, "4 of 8 done");
  for (const name of [/logo/, "Build your structure", "Invite your managers", "Connect email for notices"]) {
    // Each one opens as the step before it is dealt with.
    await expect(step(page, name)).toHaveAttribute("aria-expanded", "true");
    await setup(page).getByRole("button", { name: "Skip for now" }).click();
  }
  await expect(page.getByRole("heading", { name: "Your company is set up" })).toBeVisible();
  await expectAccessible(page);
  await shot(page, "10-done");
  await page.getByRole("button", { name: "Open the calendar" }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto("/today");
  await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your company is set up" })).toHaveCount(0);
});
