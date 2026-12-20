import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PERMISSIONS, permissionsOf, type Me, type RolesPage } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";

/**
 * Custom roles (docs/adr/0065). With no roles edited, ScribeAmerica's three manager roles keep
 * their exact grants. A Senior Chief makes a "Regional Lead" role, gives it to a Chief Scribe,
 * and what that person may do follows the role, not the built-in table.
 */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { am: "usr_am", senior: "usr_senior", chief: "usr_chief", chief2: "usr_chief2" } as const;

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}
const me = async (who: keyof typeof WHO) => (await call(who, "GET", "/me")).json as Me;
const roles = async () => ((await call("senior", "GET", "/roles")).json as RolesPage).roles;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_am', 'org_a', 'am@x.test', 'Alex Manager', 'account_manager'), ('usr_senior', 'org_a', 's@x.test', 'Sam Senior', 'senior_chief'), ('usr_chief', 'org_a', 'c@x.test', 'Cara Chief', 'chief_scribe'), ('usr_chief2', 'org_a', 'c2@x.test', 'Dee Chief', 'chief_scribe')`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cli_um', 'org_a', 'University of Miami')`,
    `INSERT INTO divisions (id, org_id, name, client_id) VALUES ('div_1', 'org_a', 'ED', 'cli_um')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_1')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

let lead = "";

describe("custom roles", () => {
  it("starts with the three built-in roles and ScribeAmerica's grants, unchanged", async () => {
    expect((await me("am")).permissions).toEqual([...PERMISSIONS]);
    expect((await me("senior")).permissions).toEqual(permissionsOf("senior_chief"));
    expect((await me("chief")).permissions).toEqual(["schedule"]);
    expect((await me("chief")).roleName).toBe("Chief Scribe");
    expect((await me("chief")).divisionIds).toEqual(["div_1"]);
    const list = await roles();
    expect(list.map((r) => [r.id, r.name, r.reach, r.changed])).toEqual([
      ["account_manager", "Senior Account Manager", "all", false],
      ["senior_chief", "Senior Chief Scribe", "all", false],
      ["chief_scribe", "Chief Scribe", "assigned", false],
    ]);
    expect(list.find((r) => r.id === "chief_scribe")?.holders.map((h) => h.name)).toEqual(["Cara Chief", "Dee Chief"]);
    // A Chief Scribe can't change roles; the routes they couldn't reach before stay shut.
    expect((await call("chief", "POST", "/roles", { name: "X", permissions: ["schedule"] })).status).toBe(403);
    expect((await call("chief", "GET", "/team/members")).status).toBe(403);
  });

  it("lets a Senior Chief make a role, but only with permissions they have", async () => {
    expect((await call("senior", "POST", "/roles", { name: "Too much", permissions: ["schedule", "top_access"], reach: "all" })).status).toBe(403);
    expect((await call("senior", "POST", "/roles", { name: "No app", permissions: ["settings"] })).status).toBe(400);
    expect((await call("senior", "POST", "/roles", { name: "chief scribe", permissions: ["schedule"] })).status).toBe(409);
    const res = await call("senior", "POST", "/roles", { name: "Regional Lead", description: "Runs a region.", permissions: ["schedule", "edit_directory", "team", "manage_roles"], reach: "assigned" });
    expect(res.status).toBe(201);
    lead = res.json.id;
    expect(lead).toMatch(/^rol_/);
  });

  it("gives the role to a Chief Scribe: their permissions follow it, their reach stays assigned", async () => {
    const res = await call("senior", "PATCH", "/team/members/usr_chief", { roleId: lead });
    expect(res.status).toBe(200);
    expect(res.json.roleName).toBe("Regional Lead");
    expect(res.json.role).toBe("chief_scribe");
    const m = await me("chief");
    expect(m.permissions).toEqual(["schedule", "edit_directory", "team", "manage_roles"]);
    expect(m.roleName).toBe("Regional Lead");
    expect(m.divisionIds).toEqual(["div_1"]);
    // Now they reach routes guarded by team and manage_roles.
    expect((await call("chief", "GET", "/team/members")).status).toBe(200);
    expect((await call("chief", "POST", "/roles", { name: "Helper", permissions: ["schedule"] })).status).toBe(201);
    // ...but can't give what they don't have.
    expect((await call("chief", "POST", "/roles", { name: "Settings helper", permissions: ["schedule", "settings"] })).status).toBe(403);
  });

  it("guards changes that would move people or lock someone out", async () => {
    expect((await call("senior", "PATCH", `/roles/${lead}`, { reach: "all" })).status).toBe(409);
    expect((await call("senior", "DELETE", `/roles/${lead}`)).status).toBe(409);
    expect((await call("chief", "PATCH", `/roles/${lead}`, { permissions: ["schedule", "team"] })).status).toBe(400);
    expect((await call("senior", "PATCH", "/roles/account_manager", { permissions: ["schedule"] })).status).toBe(400);
    expect((await call("senior", "PATCH", "/roles/senior_chief", { reach: "assigned" })).status).toBe(400);
    expect((await call("am", "PATCH", "/roles/senior_chief", { permissions: [...permissionsOf("senior_chief"), "top_access"] })).status).toBe(400);
  });

  it("edits a built-in role for everyone who has it, and puts it back", async () => {
    const res = await call("senior", "PATCH", "/roles/chief_scribe", { name: "Division Lead", permissions: ["schedule", "assign_tasks"] });
    expect(res.status).toBe(200);
    expect((await me("chief2")).roleName).toBe("Division Lead");
    expect((await me("chief2")).permissions).toEqual(["schedule", "assign_tasks"]);
    expect((await roles()).find((r) => r.id === "chief_scribe")?.changed).toBe(true);
    expect((await call("senior", "POST", "/roles/chief_scribe/reset", {})).status).toBe(200);
    expect((await me("chief2")).permissions).toEqual(["schedule"]);
    expect((await me("chief2")).roleName).toBe("Chief Scribe");
  });

  it("keeps top access with someone who has it", async () => {
    const top = await call("am", "POST", "/roles", { name: "Owner", permissions: ["schedule", "team", "top_access"], reach: "all" });
    expect(top.status).toBe(201);
    // A Senior Chief can't move someone into or out of a top-access role.
    expect((await call("senior", "PATCH", "/team/members/usr_chief2", { roleId: top.json.id })).status).toBe(403);
    const res = await call("am", "PATCH", "/team/members/usr_chief2", { roleId: top.json.id });
    expect(res.status).toBe(200);
    expect(res.json.role).toBe("account_manager");
    expect((await call("senior", "DELETE", "/team/members/usr_chief2")).status).toBe(403);
    expect((await call("senior", "PATCH", "/team/members/usr_chief2", { roleId: "chief_scribe" })).status).toBe(403);
  });

  it("moves people off a custom role, then deletes it", async () => {
    expect((await call("senior", "PATCH", "/team/members/usr_chief", { roleId: "chief_scribe", divisionIds: ["div_1"] })).status).toBe(200);
    expect((await me("chief")).permissions).toEqual(["schedule"]);
    expect((await call("senior", "DELETE", `/roles/${lead}`)).status).toBe(204);
    expect((await roles()).some((r) => r.id === lead)).toBe(false);
  });
});
