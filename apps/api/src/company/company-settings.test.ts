/**
 * Settings > Company, and messages finding their company (docs/adr/0073): name, logo, sign-in rule,
 * numbers, and texts and WhatsApp messages across two companies.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
const filed: { orgId: string; text: string; fromScribeId: string | null }[] = [];
vi.mock("../whatsapp/service", async (orig) => ({
  ...(await orig<object>()),
  tasksFromWhatsApp: async (_e: unknown, orgId: string, _ai: unknown, m: { text: string; fromScribeId: string | null }) => (filed.push({ orgId, ...m }), { created: [{}] }),
}));
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CompanySettings } from "@scribe-ops/shared";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { companyIdentity } from "./identity";
import { offerFrom, setCompanyNumbers, smsFromNumber, whatsappCompanies } from "./numbers";
import { handleInbound } from "../whatsapp/business";
import { handleReply, recordOffer } from "../shift-tools/sms-reply";
import { buildMimeMessage } from "../email/mime";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const waits: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const run = (sql: string, ...args: unknown[]) => t.DB.prepare(sql).bind(...args).run();

beforeAll(async () => {
  t = await testD1();
  env = {
    DB: t.DB, APP_URL: "http://localhost:5173/", API_URL: "http://localhost:8787", DEV_LOGIN: "1", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "",
    WHATSAPP_APP_SECRET: "x", WHATSAPP_VERIFY_TOKEN: "x", WHATSAPP_ACCESS_TOKEN: "x", WHATSAPP_PHONE_NUMBER_ID: "10000", SMS_FROM_NUMBER: "+15550000000",
  } as unknown as Bindings;
  await run("INSERT INTO orgs (id, name, slug) VALUES ('org_a', 'Acme Care', 'acme'), ('org_b', 'Beta Staffing', 'beta')");
  await run(`INSERT INTO users (id, org_id, email, name, role) VALUES
    ('usr_a', 'org_a', 'ann@acme.example', 'Ann', 'account_manager'), ('usr_ac', 'org_a', 'cy@acme.example', 'Cy Chief', 'chief_scribe'),
    ('usr_ap', 'org_a', 'doc@clinic.example', 'Doc', 'provider'), ('usr_b', 'org_b', 'bo@beta.example', 'Bo', 'account_manager')`);
  await run(`INSERT INTO scribes (id, org_id, name, work_email, phone, active) VALUES
    ('scr_a', 'org_a', 'Lee A', 'lee@old.example', '(555) 010-0001', 1), ('scr_gone', 'org_a', 'Gone', 'gone@old.example', '(555) 010-0009', 0),
    ('scr_ab', 'org_a', 'Both A', 'both@acme.example', '555-010-0003', 1), ('scr_b', 'org_b', 'Kim B', 'kim@beta.example', '+1 555 010 0002', 1), ('scr_ba', 'org_b', 'Both B', 'both@beta.example', '(555) 010-0003', 1)`);
  await run("INSERT INTO messaging_settings (org_id, whatsapp_number_on, sms_on) VALUES ('org_a', 1, 1), ('org_b', 1, 1)");
}, 120_000);
afterAll(() => t?.dispose());

async function call<T = Record<string, any>>(method: string, path: string, body?: unknown, email = "ann@acme.example") {
  const login = await app.fetch(new Request("http://localhost:8787/auth/dev-login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) }), env, ctx);
  const { token } = (await login.json()) as { token: string };
  const res = await app.fetch(new Request(`http://localhost:8787${path}`, { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }), env, ctx);
  await Promise.all(waits.splice(0));
  return { status: res.status, json: (await res.json().catch(() => null)) as T };
}
const publicGet = (path: string) => app.fetch(new Request(`http://localhost:8787${path}`), env, ctx);

describe("name and sender name", () => {
  it("saves them, logs it, and leaves the other company alone", async () => {
    const r = await call<CompanySettings>("PUT", "/api/company", { name: " Acme Health ", senderName: "Acme Scheduling" });
    expect(r.json).toMatchObject({ name: "Acme Health", senderName: "Acme Scheduling", address: null });
    expect((await call("GET", "/api/me")).json.company.name).toBe("Acme Health");
    expect((await companyIdentity(env, "org_a")).senderName).toBe("Acme Scheduling");
    expect((await call<CompanySettings>("GET", "/api/company", undefined, "bo@beta.example")).json).toMatchObject({ name: "Beta Staffing", senderName: null });
    const log = await t.DB.prepare("SELECT summary FROM activity_log WHERE org_id = 'org_a' AND action = 'settings.company'").first<{ summary: string }>();
    expect(log?.summary).toBe("renamed the company from Acme Care to Acme Health and set the notice sender name to Acme Scheduling");
  });

  it("refuses an empty name, line breaks, and managers without the settings permission", async () => {
    expect((await call("PUT", "/api/company", { name: " ", senderName: null })).status).toBe(400);
    expect((await call("PUT", "/api/company", { name: "Acme", senderName: "A\r\nBcc: x@y.z" })).status).toBe(400);
    expect((await call("PUT", "/api/company", { name: "Mine", senderName: null }, "cy@acme.example")).status).toBe(403);
  });

  it("puts the sender name in the From header only when there is one", () => {
    const m = { to: "x@y.test", subject: "Hi", body: "Hello" };
    expect(buildMimeMessage({ ...m, from: { name: "Acme Scheduling", email: "team@gmail.test" } })).toMatch(/^From: .*Acme Scheduling.*<team@gmail\.test>/m);
    expect(buildMimeMessage(m)).not.toMatch(/^From:/m);
  });
});

describe("logo", () => {
  it("saves, serves publicly by company, changes version, and is removed", async () => {
    const put = await call<CompanySettings>("PUT", "/api/company/logo", { dataUrl: PNG });
    expect(put.json.logoUrl).toMatch(/^\/auth\/company\/logo\?c=acme&v=/);
    const img = await publicGet(put.json.logoUrl!);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/png");
    expect((await publicGet("/auth/company/logo?c=beta")).status).toBe(404);
    expect((await companyIdentity(env, "org_a")).logoUrl).toBe(`http://localhost:5173${put.json.logoUrl}`);
    expect((await call<CompanySettings>("DELETE", "/api/company/logo")).json.logoUrl).toBeNull();
    expect((await publicGet(put.json.logoUrl!)).status).toBe(404);
  });

  it("takes only PNG and JPEG, and only from people who can change settings", async () => {
    for (const dataUrl of ["data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,PHN2Zz4=", "https://evil.example/x.png"]) expect((await call("PUT", "/api/company/logo", { dataUrl })).status).toBe(400);
    expect((await call("PUT", "/api/company/logo", { dataUrl: PNG }, "cy@acme.example")).status).toBe(403);
  });
});

describe("sign-in rule", () => {
  it("never locks out the person saving it", async () => {
    const r = await call("PUT", "/api/company/sign-in-rule", { domains: ["other.example"], confirm: true });
    expect(r).toMatchObject({ status: 409, json: { error: "own_email" } });
  });

  it("names who it would lock out, and saves once confirmed", async () => {
    const r = await call("PUT", "/api/company/sign-in-rule", { domains: ["@Acme.example"] });
    // Not the provider (exempt), not the scribe who left, not anyone in the other company.
    expect(r).toMatchObject({ status: 409, json: { error: "locks_out", count: 1, names: ["Lee A"] } });
    expect((await call<CompanySettings>("GET", "/api/company")).json.signInDomains).toEqual([]);
    expect((await call<CompanySettings>("PUT", "/api/company/sign-in-rule", { domains: ["@Acme.example"], confirm: true })).json.signInDomains).toEqual(["acme.example"]);
    expect((await companyIdentity(env, "org_a")).signInDomains).toEqual(["acme.example"]);
    expect((await companyIdentity(env, "org_b")).signInDomains).toBeNull();
    expect((await call("GET", "/api/me")).json.company.emailDomain).toBe("acme.example");
    expect((await call("PUT", "/api/company/sign-in-rule", { domains: ["not a domain"] })).status).toBe(400);
    expect((await call<CompanySettings>("PUT", "/api/company/sign-in-rule", { domains: [] })).json.signInDomains).toEqual([]);
  });
});

describe("numbers", () => {
  it("shows the shared number until the company has its own, and never lets two share one", async () => {
    expect((await call<CompanySettings>("GET", "/api/company")).json.sms).toEqual({ kind: "shared", number: "+15550000000", on: true });
    expect(await setCompanyNumbers(env, "org_a", { smsNumber: "+15551110000", whatsappPhoneNumberId: "20000", whatsappNumber: "+15551110001" })).toEqual({ ok: true });
    expect((await call<CompanySettings>("GET", "/api/company")).json).toMatchObject({ sms: { kind: "own", number: "+15551110000" }, whatsapp: { kind: "own", number: "+15551110001" } });
    expect(await setCompanyNumbers(env, "org_b", { smsNumber: "+15551110000", whatsappPhoneNumberId: null, whatsappNumber: null })).toMatchObject({ ok: false, reason: "taken" });
    expect(await setCompanyNumbers(env, "org_b", { smsNumber: "+15550000000", whatsappPhoneNumberId: null, whatsappNumber: null })).toMatchObject({ ok: false, reason: "shared_number" });
    expect(await smsFromNumber(env, "org_a")).toBe("+15551110000");
    expect(await smsFromNumber(env, "org_b")).toBe("+15550000000");
    // A company can't set its own from Settings.
    expect((await call("PUT", "/api/company", { name: "Acme", senderName: null, smsNumber: "+15552220000" })).json.sms.number).toBe("+15551110000");
  });
});

const inbound = (id: string, from: string, to: string, text = "Can someone cover Friday?") => ({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: to }, messages: [{ id, from, type: "text", text: { body: text } }] } }] }],
});

describe("WhatsApp messages find their company", () => {
  beforeEach(() => void (filed.length = 0));

  it("by the number they were sent to", async () => {
    // Both people work for both companies' numbers: the number decides, not the sender.
    await handleInbound(env, inbound("m1", "15550100003", "20000"));
    expect(filed).toMatchObject([{ orgId: "org_a", fromScribeId: "scr_ab" }]);
    // Beta's scribe on Acme's number: Acme's message, from someone Acme doesn't know.
    await handleInbound(env, inbound("m2", "15550100002", "20000"));
    expect(filed[1]).toMatchObject({ orgId: "org_a", fromScribeId: null });
  });

  it("by the sender on the shared number, and drops messages to a number no one has", async () => {
    await setCompanyNumbers(env, "org_a", { smsNumber: null, whatsappPhoneNumberId: null, whatsappNumber: null });
    await handleInbound(env, inbound("m3", "15550100002", "10000"));
    await handleInbound(env, inbound("m4", "15550100001", "10000"));
    expect(filed.map((f) => [f.orgId, f.fromScribeId])).toEqual([["org_b", "scr_b"], ["org_a", "scr_a"]]);
    await handleInbound(env, inbound("m5", "15559999999", "10000"));
    await handleInbound(env, inbound("m6", "15550100001", "99999"));
    expect(filed).toHaveLength(2);
    // Meta sends it again: once is enough.
    await handleInbound(env, inbound("m4", "15550100001", "10000"));
    expect(filed).toHaveLength(2);
  });

  it("doesn't guess when the sender is in both companies: each is asked to check", async () => {
    expect((await whatsappCompanies(env, "10000", "+15550100003")).map((c) => c.orgId).sort()).toEqual(["org_a", "org_b"]);
    await handleInbound(env, inbound("m7", "15550100003", "10000", "secret plan"));
    expect(filed).toEqual([]);
    const notes = await t.DB.prepare("SELECT org_id, title, body FROM notifications WHERE title LIKE '%WhatsApp message%' ORDER BY org_id").all<{ org_id: string; title: string; body: string }>();
    expect([...new Set(notes.results.map((n) => n.org_id))]).toEqual(["org_a", "org_b"]);
    expect(JSON.stringify(notes.results)).not.toMatch(/secret plan|Beta|Acme/);
  });
});

describe("text replies find their company", () => {
  it("by the number the offer was sent from", async () => {
    await setCompanyNumbers(env, "org_a", { smsNumber: "+15551110000", whatsappPhoneNumberId: null, whatsappNumber: null });
    await run("INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_ab', 'org_a', 'both@acme.example', 'Both A', 'scribe'), ('usr_ba', 'org_b', 'both@beta.example', 'Both B', 'scribe')");
    for (const [o, z] of [["org_a", "a"], ["org_b", "b"]] as const) {
      await run("INSERT INTO sites (id, org_id, name) VALUES (?, ?, 'North')", `sit_${z}`, o);
      await run("INSERT INTO providers (id, org_id, name) VALUES (?, ?, 'Dr. Lin')", `prv_${z}`, o);
      await run("INSERT INTO shifts (id, org_id, site_id, provider_id, starts_at, ends_at, status) VALUES (?, ?, ?, ?, '2020-01-01T12:00:00Z', '2020-01-01T20:00:00Z', 'open')", `shf_${z}`, o, `sit_${z}`, `prv_${z}`);
    }
    const phone = "+15550100003";
    await recordOffer(env, { orgId: "org_a", scribeId: "scr_ab", userId: "usr_ab", shiftId: "shf_a", phone, fromNumber: "+15551110000" });
    await recordOffer(env, { orgId: "org_b", scribeId: "scr_ba", userId: "usr_ba", shiftId: "shf_b", phone, fromNumber: "+15550000000" });
    const exec = { waitUntil: () => undefined };
    // A suspended company's offers can't be answered.
    await run("UPDATE orgs SET status = 'suspended' WHERE id = 'org_a'");
    expect((await handleReply(env, phone, "YES", exec, Date.now(), "+15551110000")).outcome).toBe("no_offer");
    await run("UPDATE orgs SET status = 'active' WHERE id = 'org_a'");
    // Beta's offer is the newest; a YES to Acme's number still answers Acme's.
    expect((await handleReply(env, phone, "YES", exec, Date.now(), "+15551110000")).orgId).toBe("org_a");
    expect((await handleReply(env, phone, "YES", exec, Date.now(), "+15550000000")).orgId).toBe("org_b");
    expect(offerFrom(env, null)).toBeTruthy();
  });
});
