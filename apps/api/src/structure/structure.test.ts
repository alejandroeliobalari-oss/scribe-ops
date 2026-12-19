import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import type { StructurePage } from "@scribe-ops/shared";

/**
 * Custom org structure (docs/adr/0056). One Client, University of Miami, with three Divisions.
 * The company adds a Region Level (East, West) and moves the wall there: scribes in the East
 * no longer see the West's shifts, people or chats, though they're all one Client.
 */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { am: "usr_am", senior: "usr_senior", chief: "usr_chief", s1: "usr_s1", s2: "usr_s2", s3: "usr_s3" } as const;

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const inFuture = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort();
const page = async () => (await call("am", "GET", "/structure")).json as StructurePage;
const pickups = async (who: keyof typeof WHO) => ((await call(who, "GET", "/portal/pickups")).json.shifts as { id: string }[]).map((s) => s.id).sort();
const chats = async (who: keyof typeof WHO) => ((await call(who, "GET", "/portal/chat/channels")).json as { kind: string; name: string }[]).map((c) => `${c.kind}:${c.name}`);

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const now = new Date().toISOString();
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_am', 'org_a', 'am@x.test', 'Alex Manager', 'account_manager'), ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief'), ('usr_chief', 'org_a', 'c@x.test', 'Chief East', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_s1', 'org_a', 's1@x.test', 'Ana East', 'scribe'), ('usr_s2', 'org_a', 's2@x.test', 'Ben East', 'scribe'), ('usr_s3', 'org_a', 's3@x.test', 'Cy West', 'scribe')`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cli_um', 'org_a', 'University of Miami')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_e', 'org_a', 'East Clinic', 'America/New_York'), ('site_w', 'org_a', 'West Clinic', 'America/New_York')`,
    `INSERT INTO client_sites (site_id, client_id, org_id) VALUES ('site_e', 'cli_um', 'org_a'), ('site_w', 'cli_um', 'org_a')`,
    `INSERT INTO divisions (id, org_id, name, client_id) VALUES ('div_e1', 'org_a', 'East ED', 'cli_um'), ('div_e2', 'org_a', 'East Ortho', 'cli_um'), ('div_w1', 'org_a', 'West ED', 'cli_um')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_e1')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_e', 'org_a', 'Dr. East', 'div_e1'), ('prv_w', 'org_a', 'Dr. West', 'div_w1')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_s1', 'org_a', 'Ana East', 'a@w.test', 1, 'usr_s1'), ('scr_s2', 'org_a', 'Ben East', 'b@w.test', 1, 'usr_s2'), ('scr_s3', 'org_a', 'Cy West', 'c@w.test', 1, 'usr_s3')`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_s1', 'div_e1'), ('scr_s2', 'div_e2'), ('scr_s3', 'div_w1')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_e', 'org_a', 'prv_e', 'site_e', '${inFuture(48)}', '${inFuture(56)}', 'open', '${now}'), ('shf_w', 'org_a', 'prv_w', 'site_w', '${inFuture(50)}', '${inFuture(58)}', 'open', '${now}')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

let region = "";
let east = "";
let west = "";

describe("org structure", () => {
  it("starts as Clients > Divisions walled by Client, made from what the org already has", async () => {
    const p = await page();
    expect(p.levels.map((l) => [l.name, l.anchor, l.walls])).toEqual([
      ["Client", "client", true],
      ["Division", "division", false],
    ]);
    const parent = Object.fromEntries(p.nodes.map((n) => [n.id, n.parentId]));
    expect(parent).toEqual({ cli_um: null, div_e1: "cli_um", div_e2: "cli_um", div_w1: "cli_um" });
    expect(p.sites.map((s) => s.nodeId)).toEqual(["cli_um", "cli_um"]);
    expect(p.managers.find((m) => m.userId === "usr_chief")?.nodeIds).toEqual(["div_e1"]);
    expect(p.canEdit && p.canMoveWall).toBe(true);
    // One Client: everyone sees both shifts.
    expect(await pickups("s1")).toEqual(["shf_e", "shf_w"]);
    expect(await pickups("s3")).toEqual(["shf_e", "shf_w"]);
  });

  it("adds a Region level with groups, and keeps Divisions in their Client", async () => {
    const add = await call("am", "POST", "/structure/levels", { name: "Region" });
    expect(add.status).toBe(201);
    region = add.json.id;
    expect((await page()).levels.map((l) => l.name)).toEqual(["Client", "Region", "Division"]);
    east = (await call("am", "POST", "/structure/nodes", { levelId: region, parentId: "cli_um", name: "East" })).json.id;
    west = (await call("am", "POST", "/structure/nodes", { levelId: region, parentId: "cli_um", name: "West" })).json.id;
    for (const [div, to] of [["div_e1", east], ["div_e2", east], ["div_w1", west]]) {
      expect((await call("am", "PATCH", `/structure/nodes/${div}`, { parentId: to })).status).toBe(200);
    }
    expect((await call("am", "PUT", "/structure/sites/site_e", { nodeId: east })).status).toBe(200);
    expect((await call("am", "PUT", "/structure/sites/site_w", { nodeId: west })).status).toBe(200);
    // A Region can't go inside a Division.
    expect((await call("am", "PATCH", `/structure/nodes/${east}`, { parentId: "div_w1" })).json.message).toMatch(/inside a level above/);
    // The Clients page still sees all three Divisions and both Sites in UM.
    const overview = (await call("am", "GET", "/clients/overview")).json;
    expect(overview.clients[0].divisions.map((d: { id: string }) => d.id).sort()).toEqual(["div_e1", "div_e2", "div_w1"]);
    expect(overview.clients[0].sites.map((s: { id: string }) => s.id).sort()).toEqual(["site_e", "site_w"]);
  });

  it("refuses level orders that would break the tree", async () => {
    const p = await page();
    const [client, , division] = p.levels.map((l) => l.id);
    expect((await call("am", "PUT", "/structure/levels/order", { levelIds: [division, client, region] })).json.message).toMatch(/stay at the bottom/);
    expect((await call("am", "PUT", "/structure/levels/order", { levelIds: [region, client, division] })).json.message).toMatch(/sits inside/);
    expect((await call("am", "DELETE", `/structure/levels/${division}`)).status).toBe(400);
  });

  it("lets only senior managers move the wall", async () => {
    expect((await call("chief", "PUT", "/structure/wall", { levelId: region })).status).toBe(403);
    expect((await call("am", "PUT", "/structure/wall", { levelId: region })).status).toBe(200);
  });

  it("walls workers apart by Region", async () => {
    expect(await pickups("s1")).toEqual(["shf_e"]);
    expect(await pickups("s3")).toEqual(["shf_w"]);
    expect(ids((await call("s1", "GET", "/portal/directory")).json)).toEqual(["scr_s1", "scr_s2"]);
    expect(ids((await call("s3", "GET", "/portal/directory")).json)).toEqual(["scr_s3"]);
    expect((await call("s1", "POST", "/portal/pickups/shf_w/request")).status).toBe(404);
    // Each Region gets a home chat in place of the Client's, and the Main chat stays archived.
    expect(await chats("s1")).toEqual(["announcements:Announcements", "client:East", "division:East ED"]);
    expect(await chats("s3")).toEqual(["announcements:Announcements", "client:West", "division:West ED"]);
    expect((await call("s1", "POST", "/portal/chat/direct", { userId: "usr_s3" })).status).toBe(404);
  });

  it("gives a chief assigned to a Region every Division in it", async () => {
    expect((await call("am", "PUT", "/structure/managers/usr_chief", { nodeIds: [east] })).status).toBe(200);
    const members = (await call("am", "GET", "/team/members")).json as { userId: string; divisionIds: string[] }[];
    expect(members.find((m) => m.userId === "usr_chief")?.divisionIds.sort()).toEqual(["div_e1", "div_e2"]);
    expect(ids((await call("chief", "GET", "/directory/scribes")).json)).toEqual(["scr_s1", "scr_s2"]);
    // A Senior Chief Scribe given only the West sees only its scribes.
    expect((await call("am", "PUT", "/structure/managers/usr_senior", { nodeIds: [west] })).status).toBe(200);
    expect(ids((await call("senior", "GET", "/directory/scribes")).json)).toEqual(["scr_s3"]);
    // Ticking a Division on the Team page keeps the Region assignment.
    expect((await call("am", "PATCH", "/team/members/usr_chief", { divisionIds: ["div_w1"] })).status).toBe(200);
    expect((await page()).managers.find((m) => m.userId === "usr_chief")?.nodeIds.sort()).toEqual(["div_w1", east].sort());
  });

  it("takes the wall away", async () => {
    expect((await call("am", "PUT", "/structure/wall", { levelId: null })).status).toBe(200);
    expect(await pickups("s1")).toEqual(["shf_e", "shf_w"]);
    expect(await chats("s1")).toContain("everyone:Main chat");
    expect((await call("am", "PUT", "/structure/wall", { levelId: (await page()).levels[0]!.id })).status).toBe(200);
    expect(await chats("s1")).toEqual(["announcements:Announcements", "client:University of Miami", "division:East ED"]);
  });

  it("removes a Region level, moving what was in it up to the Client", async () => {
    expect((await call("am", "DELETE", `/structure/levels/${region}`)).status).toBe(204);
    const p = await page();
    expect(p.levels.map((l) => l.name)).toEqual(["Client", "Division"]);
    expect(Object.fromEntries(p.nodes.map((n) => [n.id, n.parentId]))).toEqual({ cli_um: null, div_e1: "cli_um", div_e2: "cli_um", div_w1: "cli_um" });
    expect(p.sites.map((s) => s.nodeId)).toEqual(["cli_um", "cli_um"]);
    expect(p.managers.find((m) => m.userId === "usr_chief")?.nodeIds).toEqual(["div_w1"]);
  });

  it("keeps the Team page's Divisions and the Clients page's Clients in the tree", async () => {
    const div = await call("am", "POST", "/team/divisions", { name: "North ED" });
    expect(div.status).toBe(201);
    const cli = await call("am", "POST", "/client-reports/clients", { name: "Jackson Health", siteIds: ["site_w"] });
    expect(cli.status).toBe(201);
    expect((await call("am", "PUT", `/clients/${cli.json.id}/divisions`, { divisionIds: [div.json.id] })).status).toBe(200);
    const p = await page();
    expect(p.nodes.find((n) => n.id === div.json.id)?.parentId).toBe(cli.json.id);
    expect(p.sites.find((s) => s.id === "site_w")?.nodeId).toBe(cli.json.id);
    expect((await call("am", "DELETE", `/client-reports/clients/${cli.json.id}`)).status).toBe(204);
    const after = await page();
    expect(after.nodes.find((n) => n.id === cli.json.id)).toBeUndefined();
    expect(after.nodes.find((n) => n.id === div.json.id)?.parentId).toBeNull();
    expect((await call("am", "DELETE", `/team/divisions/${div.json.id}`)).status).toBe(204);
    expect((await page()).nodes.find((n) => n.id === div.json.id)).toBeUndefined();
  });

  it("only lets managers who see every client change it", async () => {
    expect((await call("chief", "POST", "/structure/levels", { name: "Area" })).status).toBe(403);
    // The Senior Chief limited to some groups can read it but not change it.
    expect((await call("am", "PUT", "/structure/managers/usr_senior", { nodeIds: ["cli_um"] })).status).toBe(200);
    expect((await call("senior", "GET", "/structure")).json.canEdit).toBe(false);
    expect((await call("senior", "POST", "/structure/levels", { name: "Area" })).status).toBe(403);
    expect((await call("senior", "PUT", "/structure/wall", { levelId: null })).status).toBe(403);
  });
});
