/**
 * Company records and sign-in (docs/adr/0067): one email in several companies, sign-in on a
 * company's own address, handoff codes, and the session-vs-address check.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { createHandoff, createPick, redeemHandoff, HANDOFF_TTL_MS } from "./handoff";
import { createCompany } from "./service";

let t: Awaited<ReturnType<typeof testD1>>;
let multi: Bindings;
let single: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const SHARED = "pat@both.example";

beforeAll(async () => {
  t = await testD1();
  single = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "1", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  multi = { ...single, ROSTER_DOMAIN: "roster.test", APP_URL: "https://roster.test", API_URL: "https://roster.test" };
  const run = (sql: string, ...args: unknown[]) => t.DB.prepare(sql).bind(...args).run();
  await run("INSERT INTO orgs (id, name, slug) VALUES ('org_a', 'Acme Care', 'acme'), ('org_b', 'Beta Staffing', 'beta')");
  await run("INSERT INTO orgs (id, name, slug, sign_in_domains) VALUES ('org_c', 'Strict Co', 'strict', '[\"strict.example\"]')");
  await run("INSERT INTO orgs (id, name, slug, status) VALUES ('org_s', 'Paused Co', 'paused', 'suspended')");
  await run("INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_a', 'org_a', ?, 'Pat at Acme', 'senior_chief'), ('usr_b', 'org_b', ?, 'Pat at Beta', 'chief_scribe')", SHARED, SHARED);
  await run("INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_c', 'org_c', 'outsider@gmail.example', 'Outsider', 'chief_scribe'), ('usr_c2', 'org_c', 'in@strict.example', 'Insider', 'chief_scribe')");
  await run("INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_cp', 'org_c', 'doc@clinic.example', 'Clinic person', 'provider')");
  await run("INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_s', 'org_s', 'sam@paused.example', 'Sam', 'senior_chief')");
}, 120_000);
afterAll(() => t?.dispose());

async function call(env: Bindings, host: string, method: string, path: string, opts: { body?: unknown; token?: string; cookie?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", host };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await app.fetch(new Request(`https://${host}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), redirect: "manual" }), env, ctx);
  return { status: res.status, location: res.headers.get("location"), cookie: res.headers.get("set-cookie"), json: (await res.json().catch(() => null)) as Record<string, any> | null };
}
const devLogin = (env: Bindings, host: string, email: string, company?: string) => call(env, host, "POST", "/auth/dev-login", { body: { email, ...(company ? { company } : {}) } });

describe("one email in several companies", () => {
  it("is unique per company, not across companies", async () => {
    await expect(t.DB.prepare("INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_dup', 'org_a', ?, 'Dup', 'scribe')").bind(SHARED).run()).rejects.toThrow(/UNIQUE/);
    await t.DB.prepare("INSERT INTO scribes (id, org_id, name, work_email) VALUES ('scr_a', 'org_a', 'Lee', 'lee@both.example'), ('scr_b', 'org_b', 'Lee', 'lee@both.example')").run();
    await expect(t.DB.prepare("INSERT INTO scribes (id, org_id, name, work_email) VALUES ('scr_a2', 'org_a', 'Lee 2', 'lee@both.example')").run()).rejects.toThrow(/UNIQUE/);
  });

  it("admits only that company's person on a company's own address", async () => {
    const a = await devLogin(multi, "acme.roster.test", SHARED);
    expect(a.status).toBe(200);
    const me = await call(multi, "acme.roster.test", "GET", "/api/me", { token: a.json!.token });
    expect(me.json?.userId).toBe("usr_a");
    expect(me.json?.company).toMatchObject({ id: "org_a", name: "Acme Care", slug: "acme", logoUrl: null });
    const b = await devLogin(multi, "beta.roster.test", SHARED);
    expect((await call(multi, "beta.roster.test", "GET", "/api/me", { token: b.json!.token })).json?.userId).toBe("usr_b");
  });

  it("asks which company when signing in on the root address", async () => {
    expect((await devLogin(multi, "roster.test", SHARED)).json?.error).toBe("pick_company");
    expect((await devLogin(single, "localhost:8787", SHARED)).json?.error).toBe("pick_company");
    const picked = await devLogin(single, "localhost:8787", SHARED, "beta");
    expect((await call(single, "localhost:8787", "GET", "/api/me", { token: picked.json!.token })).json?.userId).toBe("usr_b");
  });

  it("keeps out an email no company invited", async () => {
    expect((await devLogin(multi, "acme.roster.test", "stranger@nowhere.example")).json?.error).toBe("not_invited");
    // Beta's person can't get into Acme by signing in on Acme's address.
    await t.DB.prepare("INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_bonly', 'org_b', 'only@beta.example', 'Only Beta', 'chief_scribe')").run();
    expect((await devLogin(multi, "acme.roster.test", "only@beta.example")).json?.error).toBe("not_invited");
  });
});

describe("session and address", () => {
  it("refuses a session on another company's address, and on the root", async () => {
    const a = await devLogin(multi, "acme.roster.test", SHARED);
    const wrong = await call(multi, "beta.roster.test", "GET", "/api/me", { token: a.json!.token });
    expect(wrong.status).toBe(403);
    expect(wrong.json?.error).toBe("wrong_company");
    expect((await call(multi, "roster.test", "GET", "/api/me", { token: a.json!.token })).status).toBe(403);
    expect((await call(multi, "nobody.roster.test", "GET", "/api/me", { token: a.json!.token })).status).toBe(403);
  });

  it("says which company an address belongs to", async () => {
    expect((await call(multi, "acme.roster.test", "GET", "/auth/company")).json).toEqual({ mode: "company", company: { id: "org_a", name: "Acme Care", slug: "acme", logoUrl: null, brandColor: null } });
    expect((await call(multi, "roster.test", "GET", "/auth/company")).json).toEqual({ mode: "root", company: null });
    expect((await call(multi, "nobody.roster.test", "GET", "/auth/company")).json).toEqual({ mode: "unknown", company: null });
    expect((await call(single, "localhost:8787", "GET", "/auth/company")).json).toEqual({ mode: "single", company: null });
    expect((await call(multi, "paused.roster.test", "GET", "/auth/company")).json?.status).toBe("suspended");
  });

  it("refuses a suspended company's people", async () => {
    expect((await devLogin(multi, "paused.roster.test", "sam@paused.example")).json?.error).toBe("suspended");
    await t.DB.prepare("UPDATE orgs SET status = 'active' WHERE id = 'org_s'").run();
    const s = await devLogin(single, "localhost:8787", "sam@paused.example");
    await t.DB.prepare("UPDATE orgs SET status = 'suspended' WHERE id = 'org_s'").run();
    const me = await call(single, "localhost:8787", "GET", "/api/me", { token: s.json!.token });
    expect(me.status).toBe(403);
    expect(me.json?.error).toBe("company_suspended");
  });

  it("applies a company's sign-in rule to staff only", async () => {
    expect((await devLogin(multi, "strict.roster.test", "outsider@gmail.example")).json?.error).toBe("wrong_domain");
    expect((await devLogin(multi, "strict.roster.test", "in@strict.example")).status).toBe(200);
    expect((await devLogin(multi, "strict.roster.test", "doc@clinic.example")).status).toBe(200);
  });
});

describe("handoff codes", () => {
  it("work once, on their own company's address, for a minute", async () => {
    const now = Date.now();
    const code = await createHandoff(t.DB, { userId: "usr_a", orgId: "org_a" }, now);
    expect(await redeemHandoff(t.DB, code, "org_b", now)).toBeNull();
    // A try on the wrong address doesn't use it up.
    expect(await redeemHandoff(t.DB, code, "org_a", now)).toEqual({ userId: "usr_a", next: null });
    expect(await redeemHandoff(t.DB, code, "org_a", now)).toBeNull();
    const old = await createHandoff(t.DB, { userId: "usr_a", orgId: "org_a" }, now);
    expect(await redeemHandoff(t.DB, old, "org_a", now + HANDOFF_TTL_MS + 1)).toBeNull();
    expect(await redeemHandoff(t.DB, "not-a-code", "org_a", now)).toBeNull();
  });

  it("start a session on the company address and can't be replayed", async () => {
    const code = await createHandoff(t.DB, { userId: "usr_b", orgId: "org_b" });
    expect((await call(multi, "acme.roster.test", "GET", `/auth/handoff?code=${code}`)).location).toBe("/login?error=state");
    const ok = await call(multi, "beta.roster.test", "GET", `/auth/handoff?code=${code}`);
    expect(ok.status).toBe(302);
    expect(ok.location).toBe("/");
    expect(ok.cookie).toContain("so_session=");
    expect((await call(multi, "beta.roster.test", "GET", `/auth/handoff?code=${code}`)).location).toBe("/login?error=state");
  });
});

describe("Pick your company", () => {
  it("lists the person's companies and hands them to the one they pick", async () => {
    const ticket = await createPick(t.DB, { email: SHARED, name: "Pat", googleSub: null });
    const list = await call(multi, "roster.test", "GET", "/auth/pick", { cookie: `so_pick=${ticket}` });
    expect(list.json).toEqual({
      email: SHARED,
      companies: [
        { slug: "acme", name: "Acme Care", logoUrl: null },
        { slug: "beta", name: "Beta Staffing", logoUrl: null },
      ],
    });
    const picked = await call(multi, "roster.test", "POST", "/auth/pick", { cookie: `so_pick=${ticket}`, body: { slug: "beta" } });
    expect(picked.json?.to).toMatch(/^https:\/\/beta\.roster\.test\/auth\/handoff\?code=/);
    const code = new URL(picked.json!.to).searchParams.get("code")!;
    expect((await call(multi, "beta.roster.test", "GET", `/auth/handoff?code=${encodeURIComponent(code)}`)).cookie).toContain("so_session=");
    // The ticket is spent.
    expect((await call(multi, "roster.test", "POST", "/auth/pick", { cookie: `so_pick=${ticket}`, body: { slug: "acme" } })).status).toBe(400);
  });
  it("won't hand someone to a company they don't belong to", async () => {
    const ticket = await createPick(t.DB, { email: "only@beta.example", name: "Only", googleSub: null });
    expect((await call(multi, "roster.test", "POST", "/auth/pick", { cookie: `so_pick=${ticket}`, body: { slug: "acme" } })).status).toBe(403);
  });
});

describe("Google's answer on the root address", () => {
  it("goes back to the company address that asked", async () => {
    const r = await call(multi, "roster.test", "GET", "/auth/google/callback?code=abc&state=acme.Xyz123");
    expect(r.location).toBe("https://acme.roster.test/auth/google/callback?code=abc&state=acme.Xyz123");
    const e = await call(multi, "roster.test", "GET", "/api/email/google/callback?code=abc&state=beta.Q1");
    expect(e.location).toBe("https://beta.roster.test/api/email/google/callback?code=abc&state=beta.Q1");
  });
});

describe("createCompany", () => {
  it("makes a company with its first manager at the top role", async () => {
    const made = await createCompany(t.DB, { name: "North Float Pool", slug: "north-float", owner: { email: "Boss@North.example", name: "Boss", googleSub: null } });
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const org = await t.DB.prepare("SELECT slug, status, created_by_user_id FROM orgs WHERE id = ?").bind(made.orgId).first();
    expect(org).toEqual({ slug: "north-float", status: "active", created_by_user_id: made.userId });
    const u = await t.DB.prepare("SELECT email, role FROM users WHERE id = ?").bind(made.userId).first();
    expect(u).toEqual({ email: "boss@north.example", role: "account_manager" });
  });
  it("refuses a taken, reserved or badly shaped address", async () => {
    const owner = { email: "x@y.example", name: "X", googleSub: null };
    expect(await createCompany(t.DB, { name: "Acme again", slug: "acme", owner })).toEqual({ ok: false, reason: "taken" });
    expect(await createCompany(t.DB, { name: "Owner", slug: "owner", owner })).toEqual({ ok: false, reason: "reserved" });
    expect(await createCompany(t.DB, { name: "Bad", slug: "Bad Name", owner })).toEqual({ ok: false, reason: "characters" });
  });
});
