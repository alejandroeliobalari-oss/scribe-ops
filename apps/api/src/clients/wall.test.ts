import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { postShiftCard } from "../chat/cards";

/**
 * The client wall (docs/adr/0035): University of Miami (UM) and Jackson Health (JH) each have a
 * site and a division. Scribes of one never meet scribes of the other.
 */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = {
  sam: "usr_sam", // scribe, home division UM
  kim: "usr_kim", // scribe, home division JH
  pat: "usr_pat", // scribe with no home division, assigned to a JH provider on a weekly pattern
  sam2: "usr_sam2", // senior account manager
  senior: "usr_senior", // senior chief scribe, limited to UM
  chiefJh: "usr_chief_jh",
} as const;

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

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const now = new Date().toISOString();
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam2', 'org_a', 'am@x.test', 'Alex Manager', 'account_manager')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_chief_jh', 'org_a', 'cj@x.test', 'Chief JH', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_a', 'sam@x.test', 'Sam Rivera', 'scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_kim', 'org_a', 'kim@x.test', 'Taylor Kim', 'scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_pat', 'org_a', 'pat@x.test', 'Pat Lee', 'scribe')`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cli_um', 'org_a', 'University of Miami'), ('cli_jh', 'org_a', 'Jackson Health')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_um', 'org_a', 'UM Hospital', 'America/New_York'), ('site_jh', 'org_a', 'Jackson Main', 'America/New_York'), ('site_free', 'org_a', 'Unplaced Clinic', 'America/New_York')`,
    `INSERT INTO client_sites (site_id, client_id, org_id) VALUES ('site_um', 'cli_um', 'org_a'), ('site_jh', 'cli_jh', 'org_a')`,
    `INSERT INTO divisions (id, org_id, name, client_id) VALUES ('div_um', 'org_a', 'UM ED', 'cli_um'), ('div_jh', 'org_a', 'JH Hospitalists', 'cli_jh')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief_jh', 'div_jh')`,
    `INSERT INTO manager_clients (user_id, client_id) VALUES ('usr_senior', 'cli_um')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_um', 'org_a', 'Dr. Lin', 'div_um'), ('prv_jh', 'org_a', 'Dr. Patel', 'div_jh')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, 'usr_sam'), ('scr_kim', 'org_a', 'Taylor Kim', 'kim@w.test', 1, 'usr_kim'), ('scr_pat', 'org_a', 'Pat Lee', 'pat@w.test', 1, 'usr_pat'), ('scr_new', 'org_a', 'New Hire', 'new@w.test', 1, NULL)`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_sam', 'div_um'), ('scr_kim', 'div_jh')`,
    `INSERT INTO weekly_patterns (id, org_id, provider_id, site_id, weekdays, start_time, end_time, scribe_id, valid_from) VALUES ('pat_1', 'org_a', 'prv_jh', 'site_jh', '[1]', '08:00', '16:00', 'scr_pat', '2026-01-01')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_um', 'org_a', 'prv_um', 'site_um', '${inFuture(48)}', '${inFuture(56)}', 'open', '${now}')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_jh', 'org_a', 'prv_jh', 'site_jh', '${inFuture(50)}', '${inFuture(58)}', 'open', '${now}')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, opened_at) VALUES ('shf_free', 'org_a', 'prv_um', 'site_free', '${inFuture(52)}', '${inFuture(60)}', 'open', '${now}')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("the client wall", () => {
  it("shows a scribe only their own client's open shifts, plus unplaced sites", async () => {
    expect((await call("sam", "GET", "/portal/pickups")).json.shifts.map((s: { id: string }) => s.id).sort()).toEqual(["shf_free", "shf_um"]);
    expect((await call("kim", "GET", "/portal/pickups")).json.shifts.map((s: { id: string }) => s.id).sort()).toEqual(["shf_free", "shf_jh"]);
    // Pat joins JH through the provider they're assigned to.
    expect((await call("pat", "GET", "/portal/pickups")).json.shifts.map((s: { id: string }) => s.id).sort()).toEqual(["shf_free", "shf_jh"]);
  });

  it("refuses a pickup across the wall", async () => {
    expect((await call("sam", "POST", "/portal/pickups/shf_jh/request")).status).toBe(404);
    expect((await call("sam", "POST", "/portal/pickups/shf_um/request")).status).toBe(201);
  });

  it("keeps the scribe directory and sites to the scribe's client", async () => {
    expect(ids((await call("kim", "GET", "/portal/directory")).json)).toEqual(["scr_kim", "scr_pat"]);
    expect(ids((await call("sam", "GET", "/portal/directory")).json)).toEqual(["scr_sam"]);
    expect((await call("sam", "GET", "/portal/sites")).json.map((s: { name: string }) => s.name)).toEqual(["UM Hospital", "Unplaced Clinic"]);
  });

  it("gives each client a home chat in place of the Main chat, next to Announcements for everyone", async () => {
    const sam = (await call("sam", "GET", "/portal/chat/channels")).json as { id: string; kind: string; name: string }[];
    expect(sam.map((c) => `${c.kind}:${c.name}`)).toEqual(["announcements:Announcements", "client:University of Miami", "division:UM ED"]);
    const kim = (await call("kim", "GET", "/portal/chat/channels")).json as { id: string; kind: string; name: string }[];
    expect(kim.map((c) => `${c.kind}:${c.name}`)).toEqual(["announcements:Announcements", "client:Jackson Health", "division:JH Hospitalists"]);
    const jhChat = kim.find((c) => c.kind === "client")!.id;
    expect((await call("sam", "GET", `/portal/chat/channels/${jhChat}/messages`)).status).toBe(404);
    // The Senior Account Manager sees every client's chat.
    const am = (await call("sam2", "GET", "/chat/channels")).json as { kind: string }[];
    expect(am.filter((c) => c.kind === "client")).toHaveLength(2);
    // The Senior Chief limited to UM sees only UM's.
    const senior = (await call("senior", "GET", "/chat/channels")).json as { kind: string; name: string }[];
    expect(senior.filter((c) => c.kind === "client" || c.kind === "division").map((c) => c.name)).toEqual(["University of Miami", "UM ED"]);
  });

  it("posts an open shift card in its client's home chat", async () => {
    expect(await postShiftCard(env, "org_a", "shf_jh")).toBe(true);
    expect(await postShiftCard(env, "org_a", "shf_free")).toBe(false); // no chat reaches every client
    const kim = (await call("kim", "GET", "/portal/chat/channels")).json as { id: string; kind: string }[];
    const msgs = (await call("kim", "GET", `/portal/chat/channels/${kim.find((c) => c.kind === "client")!.id}/messages`)).json;
    expect(msgs.messages.map((m: { shift: { id: string } | null }) => m.shift?.id)).toEqual(["shf_jh"]);
  });

  it("only lets people who share a client message each other", async () => {
    const people = (await call("sam", "GET", "/portal/chat/people")).json as { name: string }[];
    expect(people.map((p) => p.name)).not.toContain("Taylor Kim");
    expect(people.map((p) => p.name)).not.toContain("Chief JH");
    expect(people.map((p) => p.name)).toContain("Alex Manager");
    expect((await call("sam", "POST", "/portal/chat/direct", { userId: "usr_kim" })).status).toBe(404);
    expect((await call("kim", "POST", "/portal/chat/direct", { userId: "usr_pat" })).status).toBe(200);
  });

  it("limits a Senior Chief Scribe to their assigned clients, and a Chief Scribe to their divisions", async () => {
    // Senior Chief (UM only): UM scribes and the new hire nobody has placed yet.
    expect(ids((await call("senior", "GET", "/directory/scribes")).json)).toEqual(["scr_new", "scr_sam"]);
    expect((await call("senior", "GET", "/clients/overview")).json.clients.map((c: { name: string }) => c.name)).toEqual(["University of Miami"]);
    expect((await call("senior", "PATCH", "/client-reports/clients/cli_jh", { name: "JH", siteIds: [] })).status).toBe(404);
    // Chief Scribe of JH: their division's scribes, including one assigned to a JH provider.
    expect(ids((await call("chiefJh", "GET", "/directory/scribes")).json)).toEqual(["scr_kim", "scr_pat"]);
    // The Senior Account Manager sees everyone.
    expect(ids((await call("sam2", "GET", "/directory/scribes")).json)).toEqual(["scr_kim", "scr_new", "scr_pat", "scr_sam"]);
  });

  it("lets only the Senior Account Manager assign a Senior Chief Scribe's clients", async () => {
    expect((await call("senior", "PUT", "/clients/seniors/usr_senior", { clientIds: [] })).status).toBe(403);
    expect((await call("sam2", "PUT", "/clients/seniors/usr_chief_jh", { clientIds: [] })).status).toBe(400);
    expect((await call("sam2", "PUT", "/clients/seniors/usr_senior", { clientIds: ["cli_um", "cli_jh"] })).status).toBe(200);
    expect((await call("senior", "GET", "/clients/overview")).json.clients).toHaveLength(2);
    const page = (await call("sam2", "GET", "/clients/overview")).json;
    expect(page.canAssignSeniors).toBe(true);
    expect(page.seniorChiefs).toEqual([{ userId: "usr_senior", name: "Senior", clientIds: expect.arrayContaining(["cli_um", "cli_jh"]) }]);
    expect(page.unplacedSites.map((s: { name: string }) => s.name)).toEqual(["Unplaced Clinic"]);
    expect(page.clients.find((c: { name: string }) => c.name === "Jackson Health").scribeCount).toBe(2);
  });

  it("moves a division between clients", async () => {
    expect((await call("sam2", "PUT", "/clients/cli_um/divisions", { divisionIds: ["div_um", "div_jh"] })).status).toBe(200);
    const page = (await call("sam2", "GET", "/clients/overview")).json;
    expect(page.clients.find((c: { name: string }) => c.name === "University of Miami").divisions.map((d: { name: string }) => d.name)).toEqual(["JH Hospitalists", "UM ED"]);
    expect(page.clients.find((c: { name: string }) => c.name === "Jackson Health").divisions).toEqual([]);
    await call("sam2", "PUT", "/clients/cli_jh/divisions", { divisionIds: ["div_jh"] });
  });
});
