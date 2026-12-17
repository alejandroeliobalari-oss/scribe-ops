import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { senior: "usr_senior", north: "usr_north", south: "usr_south", sam: "usr_sam" } as const;

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const notes = async (userId: string) =>
  (await t.DB.prepare("SELECT kind, title FROM notifications WHERE user_id = ? ORDER BY created_at").bind(userId).all<{ kind: string; title: string }>()).results;
const flag = (on: boolean) => t.DB.prepare("INSERT OR REPLACE INTO feature_flags (org_id, flag, division_id, enabled) VALUES ('org_a', 'scribe_profiles', '', ?)").bind(on ? 1 : 0).run();

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_north', 'org_a', 'n@x.test', 'Chief North', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_south', 'org_a', 'so@x.test', 'Chief South', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_a', 'sam@x.test', 'Sam Rivera', 'scribe')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_s', 'org_a', 'South')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_north', 'div_n')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_south', 'div_s')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_2', 'org_a', 'Central ED', 'America/New_York')`,
    `INSERT INTO scribes (id, org_id, name, work_email, personal_email, phone, active, user_id) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 'sam@home.test', '555-0100', 1, 'usr_sam')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_kim', 'org_a', 'Taylor Kim', 'kim@w.test', 1)`,
    `INSERT INTO scribes (id, org_id, name, work_email, active) VALUES ('scr_none', 'org_a', 'No Division', 'none@w.test', 1)`,
    `INSERT INTO scribes (id, org_id, name, work_email, phone, phone_hidden, active) VALUES ('scr_both', 'org_a', 'Quinn Both', 'both@w.test', '555-0777', 1, 1)`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_sam', 'div_n'), ('scr_kim', 'div_s'), ('scr_both', 'div_n'), ('scr_both', 'div_s')`,
    `INSERT INTO site_trainings (scribe_id, site_id, trained_on) VALUES ('scr_kim', 'site_1', '2026-01-01')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("scribe profiles and change requests", () => {
  it("is off until the flag is turned on: chiefs stay read-only", async () => {
    await flag(false);
    expect((await call("north", "PATCH", "/directory/scribes/scr_sam", { phone: "1" })).status).toBe(403);
    expect((await call("north", "GET", "/scribe-profiles/scr_sam")).status).toBe(404);
    expect((await call("sam", "GET", "/portal/directory")).status).toBe(404);
    await flag(true);
  });

  it("lets a Chief Scribe edit their own division's scribes but not others", async () => {
    const own = await call("north", "PATCH", "/directory/scribes/scr_sam", { phone: "555-0199" });
    expect(own.status).toBe(200);
    expect(own.json.phone).toBe("555-0199");
    expect((await call("north", "PUT", "/directory/scribes/scr_sam/trainings", { siteIds: ["site_2"] })).status).toBe(200);
    expect((await call("north", "PATCH", "/directory/scribes/scr_kim", { phone: "1" })).status).toBe(403);
    expect((await call("north", "PUT", "/directory/scribes/scr_kim/trainings", { siteIds: [] })).status).toBe(403);
    expect((await call("north", "PATCH", "/directory/scribes/scr_none", { phone: "1" })).status).toBe(403);
  });

  it("lets either chief edit a scribe who is in both of their divisions", async () => {
    expect((await call("north", "PATCH", "/directory/scribes/scr_both", { languages: ["Spanish"] })).status).toBe(200);
    expect((await call("south", "PATCH", "/directory/scribes/scr_both", { languages: [] })).status).toBe(200);
  });

  it("keeps changing a scribe's divisions for senior roles", async () => {
    expect((await call("north", "PATCH", "/directory/scribes/scr_sam", { divisionIds: ["div_n", "div_s"] })).status).toBe(403);
    // Sending the same divisions back is not a move.
    expect((await call("north", "PATCH", "/directory/scribes/scr_sam", { divisionIds: ["div_n"], name: "Sam Rivera" })).status).toBe(200);
    expect((await call("senior", "PATCH", "/directory/scribes/scr_none", { divisionIds: ["nope"] })).status).toBe(400);
    const moved = await call("senior", "PATCH", "/directory/scribes/scr_none", { divisionIds: ["div_s", "div_n"] });
    expect(moved.json.divisionIds).toEqual(["div_n", "div_s"]);
    expect((await call("senior", "PATCH", "/directory/scribes/scr_none", { divisionIds: [] })).json.divisionIds).toEqual([]);
  });

  it("shows a profile to every manager, with whether they may edit", async () => {
    const north = await call("north", "GET", "/scribe-profiles/scr_kim");
    expect(north.status).toBe(200);
    expect(north.json).toMatchObject({ name: "Taylor Kim", divisions: [{ id: "div_s", name: "South" }], canEdit: false, canSetDivision: false });
    expect(north.json.divisionChiefs).toEqual([{ userId: "usr_south", name: "Chief South" }]);
    expect(north.json.sites.map((s: { name: string }) => s.name)).toEqual(["North Clinic"]);
    expect((await call("south", "GET", "/scribe-profiles/scr_kim")).json.canEdit).toBe(true);
    expect((await call("senior", "GET", "/scribe-profiles/scr_kim")).json).toMatchObject({ canEdit: true, canSetDivision: true });
    expect((await call("sam", "GET", "/scribe-profiles/scr_kim")).status).toBe(403);
  });

  it("sends a change request to the other division's chief, who approves it", async () => {
    expect((await call("north", "POST", "/scribe-profiles/change-requests", { scribeId: "scr_sam", changes: { phone: "2" } })).status).toBe(409);
    const nothing = await call("north", "POST", "/scribe-profiles/change-requests", { scribeId: "scr_kim", changes: { name: "Taylor Kim" } });
    expect(nothing.json.error).toBe("no_changes");

    const sent = await call("north", "POST", "/scribe-profiles/change-requests", {
      scribeId: "scr_kim",
      changes: { phone: "555-0123", siteIds: ["site_1", "site_2"], name: "Taylor Kim" },
      note: "Trained at Central ED last week",
    });
    expect(sent.status).toBe(201);
    expect(sent.json.changes).toEqual({ phone: "555-0123", siteIds: ["site_1", "site_2"] });
    expect(sent.json.lines).toEqual([
      { field: "phone", label: "Phone", from: "None", to: "555-0123" },
      { field: "siteIds", label: "Site Training", from: "North Clinic", to: "Central ED, North Clinic" },
    ]);
    expect(sent.json).toMatchObject({ status: "pending", canDecide: false, mine: true, divisionNames: ["South"] });
    expect((await notes("usr_south")).map((n) => n.kind)).toEqual(["scribe_change_requested"]);
    expect(await notes("usr_senior")).toEqual([]);

    // The South chief's inbox has it; the North chief's inbox doesn't.
    const inbox = await call("south", "GET", "/scribe-profiles/change-requests?box=inbox");
    expect(inbox.json.map((r: { id: string; canDecide: boolean }) => [r.id, r.canDecide])).toEqual([[sent.json.id, true]]);
    expect((await call("north", "GET", "/scribe-profiles/change-requests?box=inbox")).json).toEqual([]);
    expect((await call("north", "POST", `/scribe-profiles/change-requests/${sent.json.id}/approve`, {})).status).toBe(403);

    const ok = await call("south", "POST", `/scribe-profiles/change-requests/${sent.json.id}/approve`, { note: "Thanks" });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ status: "approved", decidedBy: { name: "Chief South" }, decisionNote: "Thanks" });
    const kim = await call("senior", "GET", "/scribe-profiles/scr_kim");
    expect(kim.json.phone).toBe("555-0123");
    expect(kim.json.sites.map((s: { name: string }) => s.name)).toEqual(["Central ED", "North Clinic"]);
    // Kept the original trained-on date for the site already there.
    expect(kim.json.sites.find((s: { name: string }) => s.name === "North Clinic").trainedOn).toBe("2026-01-01");
    expect((await notes("usr_north")).map((n) => n.title)).toEqual(["Chief South approved your change to Taylor Kim"]);
    expect((await call("senior", "POST", `/scribe-profiles/change-requests/${sent.json.id}/decline`, {})).status).toBe(409);
  });

  it("sends requests about a scribe with no division to the senior roles, and lets the sender withdraw", async () => {
    const sent = await call("south", "POST", "/scribe-profiles/change-requests", { scribeId: "scr_none", changes: { languages: ["Spanish"] } });
    expect(sent.status).toBe(201);
    expect((await notes("usr_senior")).map((n) => n.kind)).toEqual(["scribe_change_requested"]);
    expect((await call("north", "GET", "/scribe-profiles/change-requests?box=all")).json.some((r: { id: string }) => r.id === sent.json.id)).toBe(false);
    expect((await call("north", "DELETE", `/scribe-profiles/change-requests/${sent.json.id}`)).status).toBe(404);
    expect((await call("south", "DELETE", `/scribe-profiles/change-requests/${sent.json.id}`)).status).toBe(204);
    const all = await call("senior", "GET", `/scribe-profiles/change-requests?box=all&scribeId=scr_none`);
    expect(all.json[0]).toMatchObject({ status: "withdrawn", canDecide: false });
  });

  it("sends a request about a scribe in several divisions to all of their chiefs", async () => {
    await t.DB.prepare("INSERT INTO divisions (id, org_id, name) VALUES ('div_e', 'org_a', 'East')").run();
    await t.DB.prepare("INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_east', 'org_a', 'e@x.test', 'Chief East', 'chief_scribe')").run();
    await t.DB.prepare("INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_east', 'div_e')").run();
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, 'usr_east', ?, ?)").bind(await sha256Hex("tok-east"), Date.now() + 86_400_000, Date.now()).run();
    const before = (await notes("usr_north")).length;
    const res = await app.fetch(
      new Request("http://localhost:8787/api/scribe-profiles/change-requests", { method: "POST", headers: { authorization: "Bearer tok-east", "content-type": "application/json" }, body: JSON.stringify({ scribeId: "scr_both", changes: { phone: "555-0888" } }) }),
      env,
      ctx,
    );
    expect(res.status).toBe(201);
    expect((await notes("usr_north")).length).toBe(before + 1);
    expect((await notes("usr_south")).map((n) => n.title)).toContain("Chief East asked to change Quinn Both");
    const view = (await res.json()) as { divisionNames: string[]; id: string };
    expect(view.divisionNames).toEqual(["North", "South"]);
    // Either chief decides it.
    expect((await call("north", "GET", "/scribe-profiles/change-requests?box=inbox")).json.some((r: { id: string }) => r.id === view.id)).toBe(true);
    expect((await call("south", "POST", `/scribe-profiles/change-requests/${view.id}/decline`, { note: "Not right" })).json.status).toBe("declined");
  });

  it("refuses patient information in the note", async () => {
    const res = await call("north", "POST", "/scribe-profiles/change-requests", { scribeId: "scr_kim", changes: { phone: "9" }, note: "Patient John Smith DOB 01/02/1960 MRN 1234567" });
    expect(res.status).toBe(422);
  });

  it("gives scribes a directory without personal details, and their own record", async () => {
    const dir = await call("sam", "GET", "/portal/directory");
    expect(dir.status).toBe(200);
    const kim = dir.json.find((r: { id: string }) => r.id === "scr_kim");
    expect(kim).toEqual({ id: "scr_kim", name: "Taylor Kim", workEmail: "kim@w.test", phone: "555-0123", divisionNames: ["South"], siteNames: ["Central ED", "North Clinic"], languages: [], me: false });
    // Quinn hid their phone; personal emails never show.
    expect(dir.json.find((r: { id: string }) => r.id === "scr_both")).toMatchObject({ phone: null, divisionNames: ["North", "South"] });
    expect(JSON.stringify(dir.json)).not.toContain("555-0777");
    expect(JSON.stringify(dir.json)).not.toContain("home.test");
    // Sam hides theirs from the Me page.
    const hidden = await call("sam", "PATCH", "/portal/profile", { phone: "555-0199", personalEmail: "sam@home.test", phoneHidden: true });
    expect(hidden.json.phoneHidden).toBe(true);
    expect((await call("north", "GET", "/scribe-profiles/scr_sam")).json.phone).toBe("555-0199");
    const mine = await call("sam", "GET", "/portal/on-file");
    expect(mine.json).toMatchObject({ name: "Sam Rivera", divisionNames: ["North"], chiefs: ["Chief North"], sites: [{ name: "Central ED" }] });
    expect((await call("sam", "GET", "/scribe-profiles/change-requests")).status).toBe(403);
  });
});
