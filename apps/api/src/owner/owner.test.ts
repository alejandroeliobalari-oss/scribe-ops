/**
 * Owner console and support access (docs/adr/0071), against a real local D1 with the demo seed:
 * who is staff, suspend/close/reopen, who hears about app-wide trouble, and what support may see.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ LIVE_USER: "x-u", LIVE_NAME: "x-n", LIVE_CHANNELS: "x-c", emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async (r: Request) => new Response(r.headers.get("x-u"), { status: 200 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OwnerCompanyDetail, OwnerCompanyRow, SupportGrantView } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import type { Bindings } from "../env";
import { app } from "../index";
import { dumpDatabase } from "../ops/backup";
import { reportError } from "../ops/errors";
import { orgsForRun } from "../ops/org-batch";
import { fillCompany } from "../test/org-fill";
import { testD1 } from "../test/d1";
import { closedToSupport } from "./support";
import { staffEmails } from "./staff";

let t: Awaited<ReturnType<typeof testD1>>;
let single: Bindings;
let multi: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const settle = async () => {
  while (pending.length) await Promise.all(pending.splice(0));
};
const STAFF = "owner@roster.example";
const MANAGER = "test-token-manager";
const HOST = "localhost:8787";

const run = (sql: string, ...args: unknown[]) => t.DB.prepare(sql).bind(...args).run();
const one = <T>(sql: string, ...args: unknown[]) => t.DB.prepare(sql).bind(...args).first<T>();

async function call<T = any>(method: string, path: string, o: { body?: unknown; cookie?: string; token?: string; env?: Bindings; host?: string; headers?: Record<string, string> } = {}) {
  const host = o.host ?? HOST;
  const headers: Record<string, string> = { host, "content-type": "application/json", ...o.headers };
  if (o.cookie) headers.cookie = o.cookie;
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  const res = await app.fetch(new Request(`http://${host}${path}`, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body), redirect: "manual" }), o.env ?? single, ctx);
  const text = await res.clone().text();
  await settle();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: a redirect or a file.
  }
  return { status: res.status, json: json as T, res, cookie: res.headers.get("set-cookie") ?? "", location: res.headers.get("location") };
}
const cookieOf = (raw: string, name: string) => raw.match(new RegExp(`${name}=[^;,]+`))?.[0] ?? "";
async function staffCookie(env = single, host = HOST) {
  const r = await call("POST", "/auth/dev-login", { body: { email: STAFF, for: "owner" }, env, host });
  expect(r.status).toBe(200);
  return cookieOf(r.cookie, "so_staff");
}

beforeAll(async () => {
  t = await testD1();
  single = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "1", FIRST_ADMIN_EMAIL: "", SMS_FROM_NUMBER: "+15550000000", WHATSAPP_PHONE_NUMBER_ID: "10000", ROSTER_STAFF_EMAILS: ` ${STAFF.toUpperCase()} , second@roster.example`, GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" } as unknown as Bindings;
  multi = { ...single, ROSTER_DOMAIN: "roster.test", APP_URL: "https://roster.test", API_URL: "https://roster.test" };
  const seed = execFileSync("npx", ["tsx", join(__dirname, "../../scripts/seed.ts")], { encoding: "utf8" });
  for (const line of seed.split("\n").filter((l) => l.trim() && !l.startsWith("--"))) await t.DB.prepare(line).run();
  await run("INSERT INTO orgs (id, name, slug) VALUES ('org_two', 'Second Co', 'second')");
  await run("INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_two', 'org_two', 'boss@second.example', 'Bo Second', 'account_manager')");
  await run("UPDATE orgs SET created_by_user_id = 'usr_two' WHERE id = 'org_two'");
  await run("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, 'usr_admin', ?, ?)", await sha256Hex(MANAGER), Date.now() + 86_400_000, Date.now());
  await run("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, 'usr_two', ?, ?)", await sha256Hex("test-token-two"), Date.now() + 86_400_000, Date.now());
}, 120_000);
afterAll(() => t?.dispose());

describe("who is staff", () => {
  it("reads the list, or the first admin when there is none", () => {
    expect(staffEmails(single)).toEqual([STAFF, "second@roster.example"]);
    expect(staffEmails({ ROSTER_STAFF_EMAILS: " ", FIRST_ADMIN_EMAIL: "Me@x.example" })).toEqual(["me@x.example"]);
    expect(staffEmails({ FIRST_ADMIN_EMAIL: "" })).toEqual([]);
  });

  it("keeps everyone else out, company managers included", async () => {
    expect((await call("GET", "/api/owner/companies")).status).toBe(401);
    expect((await call("GET", "/api/owner/companies", { token: MANAGER })).status).toBe(401);
    expect((await call("POST", "/auth/dev-login", { body: { email: "boss@second.example", for: "owner" } })).status).toBe(403);
  });

  it("ends access as soon as the email leaves the list, and on sign-out", async () => {
    const cookie = await staffCookie();
    expect((await call("GET", "/api/owner/me", { cookie })).json).toEqual({ email: STAFF, name: "owner" });
    expect((await call("GET", "/api/owner/me", { cookie, env: { ...single, ROSTER_STAFF_EMAILS: "second@roster.example" } })).status).toBe(401);
    await call("POST", "/auth/owner/logout", { cookie });
    expect((await call("GET", "/api/owner/me", { cookie })).status).toBe(401);
  });

  it("lives on the shared address only, and refuses writes from other sites", async () => {
    const cookie = await staffCookie(multi, "roster.test");
    expect((await call("GET", "/api/owner/me", { cookie, env: multi, host: "roster.test" })).status).toBe(200);
    const wrong = await call("GET", "/api/owner/me", { cookie, env: multi, host: "second.roster.test" });
    expect(wrong.status).toBe(404);
    expect(wrong.json.to).toBe("https://roster.test/owner");
    expect((await call("POST", "/auth/dev-login", { body: { email: STAFF, for: "owner" }, env: multi, host: "second.roster.test" })).status).toBe(403);
    expect((await call("PUT", "/api/owner/companies/org_two/status", { cookie, env: multi, host: "roster.test", body: { status: "suspended" }, headers: { origin: "https://second.roster.test" } })).status).toBe(403);
  });
});

describe("companies", () => {
  it("lists every company with counts, and who started the ones that signed up", async () => {
    const cookie = await staffCookie();
    const rows = (await call<OwnerCompanyRow[]>("GET", "/api/owner/companies", { cookie })).json;
    expect(rows.map((r) => r.id).sort()).toEqual(["org_demo", "org_two"]);
    const demo = rows.find((r) => r.id === "org_demo")!;
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const want = await one<{ n: number }>("SELECT count(DISTINCT scribe_id) n FROM shifts WHERE org_id = 'org_demo' AND status = 'assigned' AND draft = 0 AND starts_at >= ? AND starts_at < ?", since, new Date().toISOString());
    expect(demo.activeWorkers).toBe(want!.n);
    expect(demo.managers).toBeGreaterThan(0);
    expect(demo.lastActiveAt).toBeTruthy();
    const ups = (await call("GET", "/api/owner/sign-ups", { cookie })).json;
    expect(ups).toHaveLength(1);
    expect(ups[0]).toMatchObject({ id: "org_two", startedBy: { name: "Bo Second", email: "boss@second.example" } });
    const detail = (await call<OwnerCompanyDetail>("GET", "/api/owner/companies/org_demo", { cookie })).json;
    expect(detail.counts.workers).toBeGreaterThan(0);
    expect(detail.contacts.length).toBeGreaterThan(0);
    expect((await call("GET", "/api/owner/companies/nope", { cookie })).status).toBe(404);
    expect((await call("GET", "/api/owner/health", { cookie })).json.usage.metrics.map((m: { metric: string }) => m.metric)).not.toContain("gmail_sends");
  });

  it("suspends, resumes, closes and exports one company, and leaves the other alone", async () => {
    const cookie = await staffCookie();
    const set = (status: string, confirmName?: string) => call("PUT", "/api/owner/companies/org_two/status", { cookie, body: { status, confirmName } });
    const two = () => call("GET", "/api/me", { token: "test-token-two" });
    expect((await two()).status).toBe(200);
    expect((await call("POST", "/api/owner/companies/org_two/export", { cookie })).status).toBe(409);

    expect((await set("suspended")).json.status).toBe("suspended");
    expect((await two()).json.error).toBe("company_suspended");
    expect((await call("GET", "/api/me", { token: MANAGER })).status).toBe(200);
    expect(await orgsForRun(single, "test-loop")).toEqual(["org_demo"]);
    await set("suspended");
    expect((await set("active")).json.status).toBe("active");
    expect((await two()).status).toBe(200);

    expect((await set("closed", "Wrong Co")).status).toBe(422);
    expect((await set("closed", "second co")).json.status).toBe("closed");
    expect(await one("SELECT id FROM sessions WHERE user_id = 'usr_two'")).toBeNull();
    const zip = await call("POST", "/api/owner/companies/org_two/export", { cookie });
    expect(zip.status).toBe(200);
    expect(zip.res.headers.get("content-disposition")).toContain("roster-second-");
    expect((await set("active")).json.status).toBe("active");

    // One line per real change, in both logs.
    const mine = (await call<{ summary: string }[]>("GET", "/api/owner/log", { cookie })).json.map((l) => l.summary);
    expect(mine).toEqual(["Reopened Second Co", "Exported Second Co's data", "Closed Second Co", "Resumed Second Co", "Suspended Second Co"]);
    expect((await one<{ n: number }>("SELECT count(*) n FROM activity_log WHERE org_id = 'org_two' AND actor_name LIKE '%Roster support%'"))!.n).toBe(5);
  });

  it("assigns a company's own numbers, and refuses shared, taken and half-filled ones", async () => {
    const cookie = await staffCookie();
    const put = (id: string, body: unknown, o: { cookie?: string; token?: string } = { cookie }) => call("PUT", `/api/owner/companies/${id}/numbers`, { ...o, body });
    const own = { smsNumber: "+15551110000", whatsappPhoneNumberId: "20000", whatsappNumber: "+15551110001" };
    const none = { smsNumber: null, whatsappPhoneNumberId: null, whatsappNumber: null };
    // Never a company's own manager.
    expect((await put("org_two", own, { token: "test-token-two" })).status).toBe(401);
    expect((await put("nope", own)).status).toBe(404);
    expect((await call<OwnerCompanyDetail>("GET", "/api/owner/companies/org_two", { cookie })).json.numbers).toMatchObject({ sms: { kind: "shared" }, whatsapp: { kind: "shared" }, own: none });

    const set = await put("org_two", own);
    expect(set.status).toBe(200);
    expect(set.json.numbers).toMatchObject({ sms: { kind: "own", number: own.smsNumber }, whatsapp: { kind: "own", number: own.whatsappNumber }, own });
    expect(set.json.log[0].summary).toBe("Set numbers for Second Co: texts +15551110000, WhatsApp +15551110001");
    expect(await one("SELECT actor_name, summary FROM activity_log WHERE org_id = 'org_two' AND action = 'company.numbers'")).toEqual({ actor_name: "owner (Roster support)", summary: "Roster support set your messaging numbers: texts +15551110000, WhatsApp +15551110001" });
    // Saving the same again records nothing.
    expect((await put("org_two", own)).json.log).toHaveLength(set.json.log.length);

    expect((await put("org_demo", { ...none, smsNumber: own.smsNumber })).json).toMatchObject({ error: "taken", field: "smsNumber" });
    expect((await put("org_demo", { ...own, smsNumber: null })).json).toMatchObject({ error: "taken", field: "whatsappPhoneNumberId" });
    expect((await put("org_demo", { ...none, smsNumber: "+15550000000" })).json).toMatchObject({ error: "shared_number", field: "smsNumber" });
    expect((await put("org_demo", { ...none, whatsappNumber: "+15551110002" })).status).toBe(400);
    expect((await put("org_demo", { ...none, smsNumber: "555 1234" })).status).toBe(400);

    const back = await put("org_two", none);
    expect(back.json.numbers.sms).toMatchObject({ kind: "shared", number: "+15550000000" });
    expect(back.json.log[0].summary).toBe("Set numbers for Second Co: texts shared, WhatsApp shared");
  });
});

describe("app-wide trouble", () => {
  const alerts = () => t.DB.prepare("SELECT org_id, user_id, link FROM notifications WHERE kind = 'system_alert' ORDER BY created_at").all<{ org_id: string; user_id: string; link: string }>().then((r) => r.results);

  it("goes to staff who have a manager login, not to every company", async () => {
    await reportError({ ...single, ROSTER_STAFF_EMAILS: "boss@second.example" }, { where: "cron test-a", error: new Error("boom") });
    expect(await alerts()).toEqual([{ org_id: "org_two", user_id: "usr_two", link: "/owner/health" }]);
    await run("DELETE FROM notifications WHERE kind = 'system_alert'");
  });

  it("still reaches the companies when no staff member has a login", async () => {
    await reportError(single, { where: "cron test-b", error: new Error("boom") });
    expect(new Set((await alerts()).map((a) => a.org_id))).toEqual(new Set(["org_demo", "org_two"]));
  });

  it("hides them from companies once each has its own address", async () => {
    const own = await call("GET", "/api/security/errors", { token: MANAGER });
    expect(own.json.map((e: { where: string }) => e.where)).toContain("cron test-b");
    const { slug } = (await one<{ slug: string }>("SELECT slug FROM orgs WHERE id = 'org_demo'"))!;
    const theirs = await call("GET", "/api/security/errors", { token: MANAGER, env: multi, host: `${slug}.roster.test` });
    expect(theirs.status).toBe(200);
    expect(theirs.json.map((e: { where: string }) => e.where)).not.toContain("cron test-b");
  });
});

describe("support access", () => {
  let support = "";

  it("needs the company to let support in", async () => {
    const cookie = await staffCookie();
    expect((await call("POST", "/api/owner/companies/org_demo/support", { cookie })).json.error).toBe("no_grant");
    expect((await call("POST", "/api/support-access", { token: MANAGER, body: { hours: 2 } })).status).toBe(400);
    const made = await call<SupportGrantView[]>("POST", "/api/support-access", { token: MANAGER, body: { hours: 4, reason: "The calendar looks wrong" } });
    expect(made.status).toBe(201);
    expect(made.json[0]).toMatchObject({ active: true, reason: "The calendar looks wrong", views: [] });

    const { to } = (await call("POST", "/api/owner/companies/org_demo/support", { cookie })).json;
    const path = to.slice(to.indexOf("/auth/"));
    const opened = await call("GET", path);
    expect(opened.location).toBe("/");
    support = cookieOf(opened.cookie, "so_support");
    expect(support).toBeTruthy();
    // Single use.
    expect((await call("GET", path)).location).toBe("/login?error=support_ended");
  });

  it("looks as a stand-in who can change nothing and isn't counted as the company's own person", async () => {
    const me = (await call("GET", "/api/me", { cookie: support })).json;
    expect(me).toMatchObject({ orgId: "org_demo", name: "owner (Roster support)", support: { staffName: "owner" } });
    expect((await call("POST", "/api/tasks", { cookie: support, body: { title: "x" } })).json.error).toBe("support_read_only");
    for (const p of ["/api/chat/channels", "/api/export/customer.zip", "/api/email/templates", "/api/security/backups/download", "/api/credentials/submissions/x/file"]) expect((await call("GET", p, { cookie: support })).json?.error, p).toBe("support_closed");
    // Live updates, but no name for others to see online.
    expect(await (await call("GET", "/live", { cookie: support, headers: { origin: "http://localhost:5173" } })).res.text()).toBe("");
  });

  it("works on every page's reads without an error, and leaves the company's data as it was", async () => {
    const filled = await fillCompany(t.DB, "org_demo", "mka");
    const strip = (sql: string) => sql.split("\n").filter((l) => !/^-- |INSERT INTO "?(support_views|ops_errors)|'system_alert'/.test(l)).join("\n");
    const before = strip((await dumpDatabase(t.DB, { orgId: "org_demo" })).sql);
    const paths = [...new Set(app.routes.filter((r) => r.method === "GET" && r.path.startsWith("/api/") && !r.path.startsWith("/api/owner") && !r.path.includes("*") && !r.path.includes("/public/")).map((r) => r.path))];
    const broken: string[] = [];
    for (const p of paths) {
      const concrete = p.split("/").map((s, i, all) => {
        if (!s.startsWith(":")) return s;
        const word = (s.slice(1).replace(/Id$/, "") === "id" ? (all[i - 1] ?? "") : s.slice(1).replace(/Id$/, "")).replace(/-/g, "_").replace(/s$/, "");
        return [...filled.ids].find(([table]) => table === word || table === `${word}s`)?.[1] ?? "none";
      }).join("/");
      const r = await call("GET", concrete, { cookie: support });
      // The marked rows (test/org-fill.ts) aren't valid data everywhere: only what works for a manager must work for support.
      if (r.status >= 500 && (await call("GET", concrete, { token: MANAGER })).status < 500) broken.push(`${p} ${r.status}`);
      if (closedToSupport(p)) expect(r.status, p).toBeGreaterThanOrEqual(400);
    }
    expect(broken).toEqual([]);
    const after = strip((await dumpDatabase(t.DB, { orgId: "org_demo" })).sql);
    const known = new Set(before.split("\n"));
    expect(after.split("\n").filter((l) => !known.has(l)).map((l) => l.slice(0, 200))).toEqual([]);
  }, 180_000);

  it("shows the company what was opened, then ends when they say so", async () => {
    const grant = (await call<SupportGrantView[]>("GET", "/api/support-access", { token: MANAGER })).json.find((g) => g.reason === "The calendar looks wrong");
    expect(grant!.views.some((v) => v.area === "Sites" && v.who === "owner")).toBe(true);
    expect(grant!.views.some((v) => v.path === "/api/me")).toBe(false);
    const ended = (await call<SupportGrantView[]>("POST", "/api/support-access/end", { token: MANAGER, body: {} })).json;
    expect(ended.every((g) => !g.active)).toBe(true);
    const r = await call("GET", "/api/sites", { cookie: support });
    expect(r.json.error).toBe("support_ended");
    expect(r.cookie).toContain("so_support=;");
  });

  it("ends when its time runs out, when staff leave, and when the company is suspended", async () => {
    const cookie = await staffCookie();
    const open = async () => {
      await call("POST", "/api/support-access", { token: MANAGER, body: { hours: 1 } });
      const { to } = (await call("POST", "/api/owner/companies/org_demo/support", { cookie })).json;
      return cookieOf((await call("GET", to.slice(to.indexOf("/auth/")))).cookie, "so_support");
    };
    let s = await open();
    expect((await call("GET", "/api/sites", { cookie: s })).status).toBe(200);
    await run("UPDATE support_grants SET ends_at = '2020-01-01T00:00:00.000Z' WHERE org_id = 'org_demo'");
    expect((await call("GET", "/api/sites", { cookie: s })).json.error).toBe("support_ended");
    s = await open();
    await call("POST", "/auth/support/leave", { cookie: s });
    expect((await call("GET", "/api/sites", { cookie: s })).json.error).toBe("support_ended");
    s = await open();
    expect((await call("GET", "/api/sites", { cookie: s, env: { ...single, ROSTER_STAFF_EMAILS: "second@roster.example" } })).json.error).toBe("support_ended");
    s = await open();
    await call("PUT", "/api/owner/companies/org_demo/status", { cookie, body: { status: "suspended" } });
    expect((await call("GET", "/api/sites", { cookie: s })).json.error).toBe("support_ended");
    expect((await one<{ n: number }>("SELECT count(*) n FROM support_grants WHERE org_id = 'org_demo' AND ended_at IS NULL AND ends_at > ?", new Date().toISOString()))!.n).toBe(0);
  });
});
