import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { DEFAULT_REPORT_SPEC, type ClientLevelImpact, type ClientsPage, type Me, type StructurePage } from "@scribe-ops/shared";

/**
 * Companies with or without clients (multi-company M7, docs/adr/0067).
 * - Float Pool (org_in) schedules only its own people: no Client level, no client pages.
 * - Shine Cleaning (org_cl) staffs two client businesses, with a client login, like ScribeAmerica.
 * Float Pool later takes on a client; Shine later goes in-house. Nobody is walled apart by surprise,
 * and real clients are never mixed together.
 */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { inAm: "usr_in_am", inS1: "usr_in_s1", clAm: "usr_cl_am", clLogin: "usr_cl_login", newAm: "usr_new_am" } as const;
type Who = keyof typeof WHO;

async function call(who: Who, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const page = async (who: Who) => (await call(who, "GET", "/structure")).json as StructurePage;
const me = async (who: Who) => (await call(who, "GET", "/me")).json as Me;
const nodeNamed = (p: StructurePage, name: string) => p.nodes.find((n) => n.name === name)!;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_in', 'Float Pool'), ('org_cl', 'Shine Cleaning'), ('org_new', 'New Co')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_in_am', 'org_in', 'am@float.test', 'Pat Lead', 'account_manager'), ('usr_in_s1', 'org_in', 's1@float.test', 'Ana Float', 'scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_cl_am', 'org_cl', 'am@shine.test', 'Sam Shine', 'account_manager'), ('usr_new_am', 'org_new', 'am@new.test', 'Nia New', 'account_manager')`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cli_mall', 'org_cl', 'City Mall'), ('cli_tower', 'org_cl', 'Harbor Tower')`,
    `INSERT INTO users (id, org_id, email, name, role, client_id) VALUES ('usr_cl_login', 'org_cl', 'boss@mall.test', 'Mall Boss', 'client', 'cli_mall')`,
    `INSERT INTO divisions (id, org_id, name, client_id) VALUES ('div_mall', 'org_cl', 'Mall crew', 'cli_mall'), ('div_tower', 'org_cl', 'Tower crew', 'cli_tower')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("companies with or without clients", () => {
  it("leaves a clients company as it is (ScribeAmerica's shape)", async () => {
    const p = await page("clAm");
    expect(p.mode).toBe("clients");
    expect(p.levels.map((l) => l.anchor)).toEqual(["client", "division"]);
    expect(p.levels.find((l) => l.walls)?.anchor).toBe("client");
    expect((await me("clAm")).noClients).toBeUndefined();
  });

  it("sets an in-house company up with no Client level and no wall", async () => {
    expect((await call("inAm", "PUT", "/structure/shape", { mode: "own" })).status).toBe(200);
    // Then it adds its own teams, a site and a worker (as setup's import would).
    for (const r of [
      `INSERT INTO divisions (id, org_id, name) VALUES ('div_icu', 'org_in', 'ICU float'), ('div_ed', 'org_in', 'ED float')`,
      `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_main', 'org_in', 'Main campus', 'America/New_York')`,
      `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_in1', 'org_in', 'Ana Float', 'a@float.test', 1, 'usr_in_s1')`,
      `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_in1', 'div_icu')`,
    ])
      await t.DB.prepare(r).run();
    const p = await page("inAm");
    expect(p.mode).toBe("own");
    expect(p.levels.map((l) => l.anchor)).toEqual(["division"]);
    expect(p.levels.some((l) => l.walls)).toBe(false);
    expect(nodeNamed(p, "ICU float").parentId).toBeNull();
    expect((await me("inAm")).noClients).toBe(true);
  });

  it("gives an in-house company no client data, and refuses to make a client", async () => {
    const overview = (await call("inAm", "GET", "/clients/overview")).json as ClientsPage;
    expect(overview.clients).toEqual([]);
    expect((await call("inAm", "GET", "/client-reports/clients")).json).toEqual([]);
    const made = await call("inAm", "POST", "/client-reports/clients", { name: "Someone", siteIds: [] });
    expect(made.status).toBe(409);
    expect(made.json.error).toBe("no_clients");
    // A report grouped by client, saved before, falls back to Divisions.
    const run = await call("inAm", "POST", "/client-reports/reports/run", { ...DEFAULT_REPORT_SPEC, groupBy: "client", filters: { ...DEFAULT_REPORT_SPEC.filters, clientIds: ["cli_gone"] } });
    expect(run.status).toBe(200);
    // No client home chats: just Main chat, Announcements and the Division chats, all open.
    const chats = (await call("inS1", "GET", "/portal/chat/channels")).json as { kind: string; name: string }[];
    expect(chats.some((c) => c.kind === "client")).toBe(false);
    expect(chats.some((c) => c.kind === "everyone")).toBe(true);
  });

  it("refuses a new starting shape once groups exist", async () => {
    const res = await call("inAm", "PUT", "/structure/shape", { mode: "clients" });
    expect(res.status).toBe(400);
  });

  it("adds clients later: what was there goes under Our own and nobody is walled apart", async () => {
    const res = await call("inAm", "POST", "/structure/client-level");
    expect(res.status).toBe(201);
    const p = await page("inAm");
    expect(p.levels.map((l) => l.anchor)).toEqual(["client", "division"]);
    expect(p.levels.some((l) => l.walls)).toBe(false);
    const own = nodeNamed(p, "Our own");
    expect(own.ourOwn).toBe(true);
    expect(nodeNamed(p, "ICU float").parentId).toBe(own.id);
    expect(nodeNamed(p, "ED float").parentId).toBe(own.id);
    expect((await me("inAm")).noClients).toBeUndefined();
    // Its own locations, about to add its first client.
    expect(p.mode).toBe("both");
    const client = await call("inAm", "POST", "/client-reports/clients", { name: "Mercy Hospital", siteIds: [] });
    expect(client.status).toBe(201);
    expect((await page("inAm")).mode).toBe("both");
  });

  it("gives Our own no client logins and no business review, but keeps it in the Clients page", async () => {
    const own = nodeNamed(await page("inAm"), "Our own");
    const login = await call("inAm", "POST", `/client-portal/clients/${own.id}/logins`, { name: "X", email: "x@float.test" });
    expect(login.status).toBe(409);
    expect((await call("inAm", "GET", `/client-reports/clients/${own.id}/review?quarter=2026-Q4`)).status).toBe(404);
    const overview = (await call("inAm", "GET", "/clients/overview")).json as ClientsPage;
    expect(overview.clients.find((c) => c.id === own.id)?.internal).toBe(true);
    const health = (await call("inAm", "GET", "/client-success/overview")).json as { clients: { id: string }[] };
    expect(health.clients.some((c) => c.id === own.id)).toBe(false);
  });

  it("won't mark a client with logins as Our own", async () => {
    const res = await call("clAm", "PATCH", "/structure/nodes/cli_mall", { ourOwn: true });
    expect(res.status).toBe(400);
    expect(res.json.message).toMatch(/client login/);
  });

  it("won't stop using clients while that would mix two clients' workers", async () => {
    const impact = (await call("clAm", "GET", "/structure/client-level")).json as ClientLevelImpact;
    expect(impact.problem).toMatch(/City Mall and Harbor Tower are separate clients/);
    expect(impact.logins.map((l) => l.email)).toEqual(["boss@mall.test"]);
    expect(impact.movingUp).toBe(2);
    expect((await call("clAm", "DELETE", "/structure/client-level")).status).toBe(400);
  });

  it("goes in-house with one client left: logins removed, wall gone, divisions kept", async () => {
    expect((await call("clAm", "DELETE", "/client-reports/clients/cli_tower")).status).toBe(204);
    const res = await call("clAm", "DELETE", "/structure/client-level");
    expect(res.status).toBe(200);
    expect(res.json.loginsRemoved).toBe(1);
    const p = await page("clAm");
    expect(p.mode).toBe("own");
    expect(p.levels.some((l) => l.walls)).toBe(false);
    expect(nodeNamed(p, "Mall crew").parentId).toBeNull();
    expect((await call("clLogin", "GET", "/me")).status).toBe(401);
    const left = await t.DB.prepare("SELECT count(*) AS n FROM clients WHERE org_id = 'org_cl'").first<{ n: number }>();
    expect(left?.n).toBe(0);
    const div = await t.DB.prepare("SELECT client_id FROM divisions WHERE id = 'div_mall'").first<{ client_id: string | null }>();
    expect(div?.client_id).toBeNull();
  });

  it("lets only senior managers stop using clients", async () => {
    expect((await call("inS1", "DELETE", "/structure/client-level")).status).toBe(403);
  });

  it("starts a company that does both with Our own and the wall at Client", async () => {
    expect((await call("newAm", "PUT", "/structure/shape", { mode: "both" })).status).toBe(200);
    let p = await page("newAm");
    expect(p.levels.find((l) => l.walls)?.anchor).toBe("client");
    expect(nodeNamed(p, "Our own").ourOwn).toBe(true);
    // Changing the answer before building anything is fine.
    expect((await call("newAm", "PUT", "/structure/shape", { mode: "clients" })).status).toBe(200);
    p = await page("newAm");
    expect(p.nodes).toEqual([]);
    expect(p.levels.find((l) => l.walls)?.anchor).toBe("client");
  });
});
