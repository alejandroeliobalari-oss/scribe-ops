/**
 * Starting a company and first-run setup (docs/adr/0072): who may sign up, one company per email,
 * addresses, limits, the first session, and the setup checklist reading the company's own data.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SetupView } from "@scribe-ops/shared";
import { app } from "../index";
import type { Bindings } from "../env";
import { ownerCompanies } from "../owner/companies";
import { setupProgress } from "../setup/progress";
import { testD1 } from "../test/d1";
import { SIGN_UP_TTL_MS, createSignUpTicket } from "./handoff";
import { SIGN_UP_TICKET_COOKIE } from "./sign-up";

let t: Awaited<ReturnType<typeof testD1>>;
let single: Bindings;
let multi: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
let ip = 0;

beforeAll(async () => {
  t = await testD1();
  single = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "1", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "x", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  multi = { ...single, ROSTER_DOMAIN: "roster.test", APP_URL: "https://roster.test", API_URL: "https://roster.test" };
  const run = (sql: string) => t.DB.prepare(sql).run();
  await run("INSERT INTO orgs (id, name, slug) VALUES ('org_a', 'Acme Care', 'acme')");
  await run("INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_a', 'org_a', 'pat@acme.example', 'Pat', 'account_manager')");
  await run("INSERT INTO scribes (id, org_id, name, work_email) VALUES ('scr_a', 'org_a', 'Lee', 'lee@acme.example')");
}, 120_000);
afterAll(() => t?.dispose());

async function call(env: Bindings, method: string, path: string, opts: { body?: unknown; cookie?: string; host?: string; from?: string } = {}) {
  const host = opts.host ?? (env === multi ? "roster.test" : "localhost:5173");
  const headers: Record<string, string> = { "content-type": "application/json", host, "cf-connecting-ip": opts.from ?? `10.0.0.${++ip}` };
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await app.fetch(new Request(`https://${host}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), redirect: "manual" }), env, ctx);
  return { status: res.status, location: res.headers.get("location"), cookies: res.headers.getSetCookie().map((c) => c.split(";")[0]!), json: (await res.json().catch(() => null)) as any };
}
const ticket = async (email: string, at = Date.now()) => `${SIGN_UP_TICKET_COOKIE}=${await createSignUpTicket(t.DB, { email, name: "New Person", googleSub: null }, at)}`;
const company = (slug: string, name = "New Co") => ({ name, slug, timezone: "America/Los_Angeles" });
const orgs = async () => (await t.DB.prepare("SELECT COUNT(*) AS n FROM orgs").first<{ n: number }>())!.n;

describe("starting a company", () => {
  it("asks for a Google account first", async () => {
    expect((await call(single, "GET", "/auth/signup")).json).toEqual({ who: null, domain: null });
    expect((await call(single, "GET", "/auth/signup/address?slug=acme")).status).toBe(401);
    expect((await call(single, "POST", "/auth/signup", { body: company("no-ticket") })).status).toBe(401);
    expect((await call(single, "GET", "/auth/signup", { cookie: await ticket("old@new.example", Date.now() - SIGN_UP_TTL_MS - 1) })).json.who).toBeNull();
  });

  it("checks an address as it's typed", async () => {
    const cookie = await ticket("typing@new.example");
    const check = async (s: string) => (await call(single, "GET", `/auth/signup/address?slug=${s}`, { cookie })).json;
    expect(await check("free-one")).toEqual({ ok: true });
    expect(await check("acme")).toMatchObject({ ok: false, suggestion: "acme-2" });
    expect(await check("admin")).toMatchObject({ ok: false });
  });

  it("makes the company, its first top-role manager and a session, once per ticket", async () => {
    const cookie = await ticket("ana@first.example");
    const res = await call(single, "POST", "/auth/signup", { cookie, body: company("first-co", "First Co") });
    expect(res).toMatchObject({ status: 200, json: { to: "/today" } });
    const org = await t.DB.prepare("SELECT o.id, o.timezone, u.role, u.email, u.start_page FROM orgs o JOIN users u ON u.id = o.created_by_user_id WHERE o.slug = 'first-co'").first();
    expect(org).toMatchObject({ timezone: "America/Los_Angeles", role: "account_manager", email: "ana@first.example", start_page: "today" });
    const me = await call(single, "GET", "/api/me", { cookie: res.cookies.join("; ") });
    expect(me.json).toMatchObject({ email: "ana@first.example", settingUp: true, company: { name: "First Co" } });
    expect((await call(single, "POST", "/auth/signup", { cookie, body: company("again-co") })).status).toBe(401);
  });

  it("makes one company when the button is pressed twice at once", async () => {
    const cookie = await ticket("twice@press.example");
    const before = await orgs();
    const both = await Promise.all(["press-one", "press-two"].map((s) => call(single, "POST", "/auth/signup", { cookie, body: company(s) })));
    expect(both.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await orgs()).toBe(before + 1);
  });

  it("refuses an email that's already someone's in any company, without naming it", async () => {
    for (const email of ["pat@acme.example", "lee@acme.example"]) {
      const cookie = await ticket(email);
      expect((await call(single, "GET", "/auth/signup", { cookie })).json).toMatchObject({ inCompany: true });
      const res = await call(single, "POST", "/auth/signup", { cookie, body: company("second-co") });
      expect(res).toMatchObject({ status: 409, json: { error: "in_company" } });
      expect(JSON.stringify(res.json)).not.toMatch(/acme/i);
    }
  });

  it("keeps the ticket when the address is taken, so the form can be fixed", async () => {
    const cookie = await ticket("fix@form.example");
    expect((await call(single, "POST", "/auth/signup", { cookie, body: company("acme") })).json).toMatchObject({ field: "slug" });
    expect((await call(single, "POST", "/auth/signup", { cookie, body: company("fixed-co") })).status).toBe(200);
  });

  it("limits how many companies one network starts in an hour", async () => {
    const from = "203.0.113.9";
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await call(single, "POST", "/auth/signup", { from, cookie: await ticket(`n${i}@net.example`), body: company(`net-${i}-co`) })).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("with company addresses: starts on the shared address and hands over to the new one", async () => {
    expect((await call(multi, "GET", "/auth/signup", { host: "acme.roster.test" })).json).toMatchObject({ goTo: "https://roster.test/start" });
    expect((await call(multi, "GET", "/auth/google/login?for=start", { host: "acme.roster.test" })).location).toBe("https://roster.test/start");
    const cookie = await ticket("bo@addr.example");
    expect((await call(multi, "POST", "/auth/signup", { host: "acme.roster.test", cookie, body: company("addr-co") })).status).toBe(404);
    const res = await call(multi, "POST", "/auth/signup", { cookie, body: company("addr-co") });
    const to = new URL(res.json.to);
    expect(to.host).toBe("addr-co.roster.test");
    const landed = await call(multi, "GET", to.pathname + to.search, { host: to.host });
    expect(landed.location).toBe("/today");
  });

  it("remembers over the trip to Google whether it's for a new company, the owner console or signing in", async () => {
    const forCookie = async (q: string) => (await call(multi, "GET", `/auth/google/login${q}`)).cookies.find((c) => c.startsWith("so_oauth_for="));
    expect(await forCookie("?for=start")).toBe("so_oauth_for=start");
    expect(await forCookie("?for=owner")).toBe("so_oauth_for=owner");
    expect(await forCookie("")).toBe("so_oauth_for=");
  });

  it("offers the local stand-in for Google only locally", async () => {
    expect((await call({ ...single, DEV_LOGIN: "" } as Bindings, "POST", "/auth/signup/dev", { body: { email: "a@b.example" } })).status).toBe(404);
  });
});

describe("first-run setup", () => {
  let cookie = "";
  let orgId = "";
  const view = async () => (await call(single, "GET", "/api/setup", { cookie })).json as SetupView;
  const state = (v: SetupView) => Object.fromEntries(v.steps.map((s) => [s.id, s.state]));
  beforeAll(async () => {
    const res = await call(single, "POST", "/auth/signup", { cookie: await ticket("sue@setup.example"), body: company("setup-co") });
    cookie = res.cookies.join("; ");
    orgId = (await t.DB.prepare("SELECT id FROM orgs WHERE slug = 'setup-co'").first<{ id: string }>())!.id;
  });

  it("starts with every step to do", async () => {
    const v = await view();
    expect(v).toMatchObject({ done: 0, total: 8, finishedAt: null });
    expect(new Set(v.steps.map((s) => s.state))).toEqual(new Set(["todo"]));
  });

  it("ticks who you schedule for from the answer, whichever it is", async () => {
    expect((await call(single, "PUT", "/api/structure/shape", { cookie, body: { mode: "clients" } })).status).toBe(200);
    expect(state(await view())).toMatchObject({ who: "done", structure: "todo" });
  });

  it("ticks steps from the company's own data, and skips and reopens by hand", async () => {
    await t.DB.prepare("INSERT INTO sites (id, org_id, name) VALUES ('site_setup', ?, 'Main')").bind(orgId).run();
    expect(state(await view())).toMatchObject({ sites: "done", people: "todo" });
    const put = (s: string, to: string) => call(single, "PUT", `/api/setup/steps/${s}`, { cookie, body: { state: to } });
    expect(state((await put("email", "skipped")).json)).toMatchObject({ email: "skipped" });
    expect((await setupProgress(t.DB, [orgId, "org_a"])).get(orgId)).toMatchObject({ done: 3, total: 8 });
    expect((await setupProgress(t.DB, [orgId, "org_a"])).has("org_a")).toBe(false);
    // The owner console's Setup column (docs/adr/0071).
    const console = await ownerCompanies(single);
    expect(console.find((r) => r.id === orgId)?.setup).toMatchObject({ done: 3, total: 8 });
    expect(console.find((r) => r.id === "org_a")?.setup).toBeNull();
    expect(state((await put("email", "todo")).json)).toMatchObject({ email: "todo" });
    expect((await put("nonsense", "done")).status).toBe(404);
  });

  it("goes away when finished and comes back when asked", async () => {
    const me = async () => (await call(single, "GET", "/api/me", { cookie })).json.settingUp;
    await call(single, "PUT", "/api/setup/finished", { cookie, body: { finished: true } });
    expect(await me()).toBeUndefined();
    await call(single, "PUT", "/api/setup/finished", { cookie, body: { finished: false } });
    expect(await me()).toBe(true);
  });

  it("is nothing for a company that never had it", async () => {
    const login = await call(single, "POST", "/auth/dev-login", { body: { email: "pat@acme.example" } });
    const mine = login.cookies.join("; ");
    expect((await call(single, "GET", "/api/setup", { cookie: mine })).json).toBeNull();
    expect((await call(single, "GET", "/api/me", { cookie: mine })).json.settingUp).toBeUndefined();
  });
});
