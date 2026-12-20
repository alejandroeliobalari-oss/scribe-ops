import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MEDICAL_SCRIBE_WORDS, STARTER_KIT_INFO } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";

/** Words and starter kits (readiness WS6, docs/adr/0066). */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { sam: "usr_sam", chief: "usr_chief", scribe: "usr_scribe", other: "usr_other" } as const;

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, json: text && (text.startsWith("{") || text.startsWith("[")) ? JSON.parse(text) : null };
}

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  for (const r of [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A'), ('org_b', 'B')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_a', 'sam@x.test', 'Sam', 'account_manager'), ('usr_chief', 'org_a', 'c@x.test', 'Chief', 'chief_scribe'), ('usr_scribe', 'org_a', 's@x.test', 'Scribe', 'scribe'), ('usr_other', 'org_b', 'o@x.test', 'Other', 'account_manager')`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cli_1', 'org_a', 'North Health')`,
    `INSERT INTO divisions (id, org_id, name, client_id) VALUES ('div_1', 'org_a', 'East', 'cli_1')`,
  ])
    await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("words (docs/adr/0066)", () => {
  it("starts with ScribeAmerica's words, and /api/me carries none", async () => {
    expect((await call("chief", "GET", "/words")).json).toEqual(MEDICAL_SCRIBE_WORDS);
    expect((await call("scribe", "GET", "/me")).json.words).toBeUndefined();
    expect((await call("scribe", "GET", "/words")).status).toBe(403);
  });

  it("saves own words with the settings permission, for the org only, and shows them on /api/me", async () => {
    expect((await call("chief", "PUT", "/words", { worker: { one: "nurse", many: "nurses" } })).status).toBe(403);
    const saved = await call("sam", "PUT", "/words", { worker: { one: "Nurse", many: "Nurses" }, place: { one: "facility", many: "facilities" } });
    expect(saved.status).toBe(200);
    expect(saved.json.worker).toEqual({ one: "nurse", many: "nurses" });
    expect(saved.json.place).toEqual({ one: "facility", many: "facilities" });
    expect((await call("scribe", "GET", "/me")).json.words.worker.one).toBe("nurse");
    expect((await call("other", "GET", "/words")).json).toEqual(MEDICAL_SCRIBE_WORDS);
  });

  it("refuses blank or odd words", async () => {
    expect((await call("sam", "PUT", "/words", { worker: { one: "", many: "x" } })).status).toBe(400);
    expect((await call("sam", "PUT", "/words", { worker: { one: "<b>", many: "x" } })).status).toBe(400);
    expect((await call("sam", "PUT", "/words", { shift: { one: "a", many: "b" } })).status).toBe(400);
  });

  it("a word saved back to the default leaves no row, and shows in Settings history", async () => {
    await call("sam", "PUT", "/words", { worker: { one: "scribe", many: "scribes" }, place: { one: "site", many: "sites" } });
    const rows = await t.DB.prepare("SELECT key FROM org_words WHERE org_id = 'org_a'").all();
    expect(rows.results).toEqual([]);
    const hist = await t.DB.prepare("SELECT area FROM settings_changes WHERE org_id = 'org_a' AND area = 'words'").all();
    expect(hist.results.length).toBeGreaterThan(0);
  });
});

describe("starter kits (docs/adr/0066)", () => {
  it("previews the Medical assistants kit without changing anything", async () => {
    const p = await call("sam", "GET", "/words/kits/medical_assistants");
    expect(p.status).toBe(200);
    expect(p.json.words.map((w: { to: string }) => w.to)).toEqual(expect.arrayContaining(["Medical assistant / Medical assistants", "Clinic / Clinics", "Team / Teams", "Lead Medical Assistant"]));
    expect(p.json.addCredentials).toContain("BLS (CPR) card");
    expect(p.json.skipCredentials).toEqual(expect.arrayContaining(["HIPAA training", "Flu shot"]));
    expect(p.json.path).toEqual({ name: "New medical assistant", steps: STARTER_KIT_INFO.medical_assistants.path!.steps.length, exists: false });
    expect(p.json.skipped).toEqual([]);
    expect((await call("sam", "GET", "/words")).json).toEqual(MEDICAL_SCRIBE_WORDS);
    expect((await call("sam", "GET", "/words/kits/nurses")).status).toBe(404);
    expect((await call("chief", "GET", "/words/kits/medical_assistants")).status).toBe(403);
  });

  it("applies it: words, level and role names change; lists land as drafts", async () => {
    const res = await call("sam", "POST", "/words/kits/medical_assistants");
    expect(res.status).toBe(200);
    expect(res.json.words.kit).toBe("medical_assistants");
    expect(res.json.words.worker.one).toBe("medical assistant");
    expect(res.json.words.division).toEqual({ one: "team", many: "teams" });
    expect(res.json.words.roles.chief_scribe).toBe("Lead Medical Assistant");
    // HIPAA training and Flu shot are in Roster's starter list already (and one more of the kit's), so they're reused.
    expect(res.json.addedCredentials).toBe(3);
    expect(res.json.rulesAdded).toBe(4);
    // The chief's role label follows the renamed built-in.
    expect((await call("chief", "GET", "/me")).json.roleName).toBe("Lead Medical Assistant");
    // The training path is a draft, not published.
    const paths = await call("sam", "GET", "/training-steps");
    const ma = paths.json.find((p: { name: string }) => p.name === "New medical assistant");
    expect(ma.published).toBeNull();
    expect(ma.draft.steps.length).toBe(STARTER_KIT_INFO.medical_assistants.path!.steps.length);
    // Shift rules: a draft with the kit's rules on top of the published defaults; published unchanged.
    const rules = await call("sam", "GET", "/shift-rules");
    expect(rules.json.published.rules.map((r: { kind: string }) => r.kind)).toEqual(["provider_needs"]);
    expect(rules.json.draft.rules.map((r: { kind: string; mode: string }) => `${r.kind}:${r.mode}`)).toEqual(["provider_needs:warn", "credential:block", "credential:block", "credential:warn", "training:warn"]);
  });

  it("applying again adds nothing twice", async () => {
    const res = await call("sam", "POST", "/words/kits/medical_assistants");
    expect(res.json.addedCredentials).toBe(0);
    expect(res.json.rulesAdded).toBe(0);
    const p = await call("sam", "GET", "/words/kits/medical_assistants");
    expect(p.json.words).toEqual([]);
    expect(p.json.path.exists).toBe(true);
  });

  it("the Medical scribes kit puts the words back and keeps the lists", async () => {
    const res = await call("sam", "POST", "/words/kits/medical_scribes");
    expect(res.status).toBe(200);
    expect({ ...res.json.words, kit: null }).toEqual(MEDICAL_SCRIBE_WORDS);
    const types = await t.DB.prepare("SELECT count(*) AS n FROM requirement_types WHERE org_id = 'org_a' AND name = 'BLS (CPR) card'").first<{ n: number }>();
    expect(types?.n).toBe(1);
  });
});
