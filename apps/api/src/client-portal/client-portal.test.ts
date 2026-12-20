import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { dateIn } from "../assistant/util";

/**
 * Client logins (docs/adr/0036): a person at University of Miami (UM) sees UM's metrics and
 * nothing else; Jackson Health (JH) stays out of view, and so does every Scribe's name.
 */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { client: "usr_client", am: "usr_am", senior: "usr_senior", chief: "usr_chief", scribe: "usr_scribe" } as const;

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, text, json: text && text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : null };
}
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const from = dateIn(new Date(Date.now() - 20 * 86_400_000), "America/New_York");
const to = dateIn(new Date(), "America/New_York");
const range = `preset=custom&from=${from}&to=${to}`;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cli_um', 'org_a', 'University of Miami'), ('cli_jh', 'org_a', 'Jackson Health')`,
    `INSERT INTO users (id, org_id, email, name, role, client_id) VALUES ('usr_client', 'org_a', 'pm@um.test', 'Practice Manager', 'client', 'cli_um')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_am', 'org_a', 'am@x.test', 'Alex Manager', 'account_manager')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_chief', 'org_a', 'c@x.test', 'Chief', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_scribe', 'org_a', 'sam@x.test', 'Sam Rivera', 'scribe')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_um', 'org_a', 'UM Hospital', 'America/New_York'), ('site_jh', 'org_a', 'Jackson Main', 'America/New_York')`,
    `INSERT INTO client_sites (site_id, client_id, org_id) VALUES ('site_um', 'cli_um', 'org_a'), ('site_jh', 'cli_jh', 'org_a')`,
    `INSERT INTO divisions (id, org_id, name, client_id) VALUES ('div_um', 'org_a', 'UM Cardiology', 'cli_um'), ('div_jh', 'org_a', 'JH Hospitalists', 'cli_jh')`,
    `INSERT INTO manager_clients (user_id, client_id) VALUES ('usr_senior', 'cli_jh')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_um')`,
    `INSERT INTO providers (id, org_id, name, division_id, specialty) VALUES ('prv_um', 'org_a', 'Dr. Lin', 'div_um', 'Cardiology'), ('prv_jh', 'org_a', 'Dr. Patel', 'div_jh', 'Hospital medicine')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, 'usr_scribe')`,
    // UM: two covered 8-hour shifts (one on time, one late), one left open; a draft and a JH shift that must not count.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_1', 'org_a', 'prv_um', 'site_um', 'scr_sam', '${ago(100)}', '${ago(92)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_2', 'org_a', 'prv_um', 'site_um', 'scr_sam', '${ago(76)}', '${ago(68)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_3', 'org_a', 'prv_um', 'site_um', '${ago(52)}', '${ago(44)}', 'open', '${ago(200)}')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, draft) VALUES ('shf_draft', 'org_a', 'prv_um', 'site_um', 'scr_sam', '${ago(30)}', '${ago(22)}', 'assigned', 1)`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_jh', 'org_a', 'prv_jh', 'site_jh', 'scr_sam', '${ago(100)}', '${ago(90)}', 'assigned')`,
    `INSERT INTO attendance_records (id, org_id, shift_id, scribe_id, status) VALUES ('att_1', 'org_a', 'shf_1', 'scr_sam', 'present'), ('att_2', 'org_a', 'shf_2', 'scr_sam', 'late')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("client logins", () => {
  it("tells the client app who they are and which Client they look at", async () => {
    const me = await call("client", "GET", "/me");
    expect(me.status).toBe(200);
    expect(me.json).toMatchObject({ role: "client", client: { id: "cli_um", name: "University of Miami" }, permissions: [] });
  });

  it("shows the client their own metrics, with no scribe names", async () => {
    const r = await call("client", "GET", `/client-portal/dashboard?${range}`);
    expect(r.status).toBe(200);
    expect(r.json.client.name).toBe("University of Miami");
    expect(r.json.totals).toMatchObject({ hours: 16, covered: 2, requested: 3, providers: 1, scribes: 1, onTimeRate: 0.5, openedShifts: 1, filledShifts: 0 });
    expect(r.json.byProvider.map((p: { name: string; department: string }) => [p.name, p.department])).toEqual([["Dr. Lin", "Cardiology"]]);
    expect(r.text).not.toContain("Sam Rivera");
    expect(r.text).not.toContain("scr_sam");
    expect(r.text).not.toContain("Jackson");
  });

  it("ignores a clientId from a client login: they only ever see their own", async () => {
    const r = await call("client", "GET", `/client-portal/dashboard?clientId=cli_jh&${range}`);
    expect(r.json.client.id).toBe("cli_um");
  });

  it("refuses every other part of Roster", async () => {
    for (const path of ["/shifts", "/portal/pickups", "/directory/providers", "/directory/scribes", "/metrics", "/notifications", "/security/settings", "/chat/channels", "/clients/overview", "/team/members", "/client-reports/clients", "/tasks"]) {
      const r = await call("client", "GET", path);
      expect(r.status, path).toBe(403);
    }
  });

  it("lets managers preview a Client they can see, and no other", async () => {
    expect((await call("am", "GET", `/client-portal/dashboard?clientId=cli_um&${range}`)).status).toBe(200);
    expect((await call("senior", "GET", `/client-portal/dashboard?clientId=cli_um&${range}`)).status).toBe(404);
    expect((await call("senior", "GET", `/client-portal/dashboard?clientId=cli_jh&${range}`)).json.totals.hours).toBe(10);
    expect((await call("scribe", "GET", `/client-portal/dashboard?clientId=cli_um&${range}`)).status).toBe(403);
  });

  it("lets the team add and remove a client's logins", async () => {
    expect((await call("chief", "POST", "/client-portal/clients/cli_um/logins", { name: "X", email: "x@um.test" })).status).toBe(403);
    expect((await call("am", "POST", "/client-portal/clients/cli_um/logins", { name: "Taken", email: "s@x.test" })).status).toBe(409);
    const added = await call("am", "POST", "/client-portal/clients/cli_um/logins", { name: "Dana Director", email: "Dana@UM.test" });
    expect(added.status).toBe(201);
    expect(added.json).toMatchObject({ name: "Dana Director", email: "dana@um.test", hasSignedIn: false });
    const list = await call("am", "GET", "/client-portal/clients/cli_um/logins");
    expect(list.json.map((l: { name: string }) => l.name)).toEqual(["Dana Director", "Practice Manager"]);
    expect((await call("am", "DELETE", "/client-portal/clients/cli_um/logins/usr_client")).status).toBe(204);
    expect((await call("client", "GET", "/me")).status).toBe(401);
  });
});
