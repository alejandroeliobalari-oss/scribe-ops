import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { addDays, dateIn } from "../assistant/util";

/**
 * Provider portal (docs/adr/0051). Dr. Lin (UM Cardiology, client UM) has a provider login for
 * their MA; Dr. Patel is another provider the MA must never see. Sam is Dr. Lin's regular scribe;
 * Kim covers Sam's time off; Jo only works for Dr. Patel.
 */
let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
let pending: Promise<unknown>[] = [];
const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { ma: "usr_ma", am: "usr_am", senior: "usr_senior", chief: "usr_chief", scribe: "usr_sam", client: "usr_client" } as const;

async function raw(path: string, init: RequestInit) {
  const res = await app.fetch(new Request(`http://localhost:8787${path}`, init), env, ctx);
  await Promise.allSettled(pending);
  pending = [];
  const text = await res.text();
  return { status: res.status, text, json: text && (text.startsWith("{") || text.startsWith("[")) ? JSON.parse(text) : null, res };
}
const call = (who: keyof typeof WHO, method: string, path: string, body?: unknown) =>
  raw(`/api${path}`, { method, headers: { authorization: `Bearer tok-${who}`, "content-type": "application/json", "cf-connecting-ip": `ip-${who}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });

const today = dateIn(new Date(), "America/New_York");
const at = (n: number, h = 14) => `${addDays(today, n)}T${String(h).padStart(2, "0")}:00:00.000Z`;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO clients (id, org_id, name) VALUES ('cli_um', 'org_a', 'University of Miami')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_ma', 'org_a', 'ma@clinic.test', 'Maria Assistant', 'provider'), ('usr_am', 'org_a', 'am@x.test', 'Alex Manager', 'account_manager'), ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief'), ('usr_chief', 'org_a', 'c@x.test', 'Casey Chief', 'chief_scribe'), ('usr_sam', 'org_a', 'sam@w.test', 'Sam Rivera', 'scribe')`,
    `INSERT INTO users (id, org_id, email, name, role, client_id) VALUES ('usr_client', 'org_a', 'pm@um.test', 'Pat Practice', 'client', 'cli_um')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_um', 'org_a', 'UM Hospital', 'America/New_York')`,
    `INSERT INTO divisions (id, org_id, name, client_id) VALUES ('div_um', 'org_a', 'UM Cardiology', 'cli_um'), ('div_x', 'org_a', 'Other', NULL)`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_chief', 'div_um')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_lin', 'org_a', 'Dr. Lin', 'div_um'), ('prv_patel', 'org_a', 'Dr. Patel', 'div_x')`,
    `INSERT INTO provider_logins (user_id, provider_id, org_id) VALUES ('usr_ma', 'prv_lin', 'org_a')`,
    `INSERT INTO scribes (id, org_id, user_id, name, work_email, phone, active) VALUES ('scr_sam', 'org_a', 'usr_sam', 'Sam Rivera', 'sam@w.test', '305-555-0100', 1), ('scr_kim', 'org_a', NULL, 'Kim Lee', 'kim@w.test', '305-555-0101', 1), ('scr_jo', 'org_a', NULL, 'Jo Park', 'jo@w.test', '305-555-0102', 1)`,
    `UPDATE scribes SET phone_hidden = 1 WHERE id = 'scr_kim'`,
    `INSERT INTO weekly_patterns (id, org_id, provider_id, site_id, weekdays, start_time, end_time, scribe_id, valid_from) VALUES ('wp_lin', 'org_a', 'prv_lin', 'site_um', '[1,2,3,4,5]', '09:00', '17:00', 'scr_sam', '2026-01-01')`,
    `INSERT INTO time_off_requests (id, org_id, scribe_id, start_date, end_date, notice, status, reason) VALUES ('tor_sam', 'org_a', 'scr_sam', '${addDays(today, 2)}', '${addDays(today, 2)}', 'short', 'approved', 'private reason'), ('tor_sam2', 'org_a', 'scr_sam', '${addDays(today, 20)}', '${addDays(today, 21)}', 'short', 'finding_coverage', NULL), ('tor_den', 'org_a', 'scr_sam', '${addDays(today, 30)}', '${addDays(today, 30)}', 'short', 'denied', NULL)`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_1', 'org_a', 'prv_lin', 'site_um', 'scr_sam', '${at(1)}', '${at(1, 20)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status, time_off_request_id) VALUES ('shf_2', 'org_a', 'prv_lin', 'site_um', 'scr_kim', '${at(2)}', '${at(2, 20)}', 'assigned', 'tor_sam')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status) VALUES ('shf_3', 'org_a', 'prv_lin', 'site_um', '${at(3)}', '${at(3, 20)}', 'open')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, starts_at, ends_at, status, draft) VALUES ('shf_draft', 'org_a', 'prv_lin', 'site_um', '${at(4)}', '${at(4, 20)}', 'open', 1)`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_patel', 'org_a', 'prv_patel', 'site_um', 'scr_jo', '${at(1)}', '${at(1, 20)}', 'assigned')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("who gets in", () => {
  it("keeps Provider logins out of every other route", async () => {
    expect((await call("ma", "GET", "/shifts")).status).toBe(403);
    expect((await call("ma", "GET", "/tasks")).status).toBe(403);
    expect((await call("ma", "GET", "/client-portal/dashboard")).status).toBe(403);
    expect((await call("ma", "GET", "/photos/scr_sam")).status).toBe(403);
    expect((await call("ma", "GET", "/chat/channels")).status).toBe(403);
  });

  it("keeps everyone else out of the provider's own routes", async () => {
    for (const who of ["am", "scribe", "client"] as const) expect((await call(who, "GET", "/provider-portal/mine/schedule")).status).toBe(403);
  });

  it("tells /me which providers the login sees", async () => {
    expect((await call("ma", "GET", "/me")).json).toMatchObject({ role: "provider", providers: [{ id: "prv_lin", name: "Dr. Lin" }] });
  });
});

describe("My schedule", () => {
  it("shows the linked provider's shifts with who is covering, and nobody else's", async () => {
    const s = (await call("ma", "GET", "/provider-portal/mine/schedule")).json;
    expect(s.providers).toEqual([{ id: "prv_lin", name: "Dr. Lin" }]);
    const byId = Object.fromEntries(s.shifts.map((x: { id: string }) => [x.id, x]));
    expect(Object.keys(byId).sort()).toEqual(["shf_1", "shf_2", "shf_3"]);
    expect(byId.shf_1).toMatchObject({ state: "covered", scribe: { name: "Sam Rivera" }, offScribeName: null });
    expect(byId.shf_2).toMatchObject({ state: "covered", scribe: { name: "Kim Lee" }, offScribeName: "Sam Rivera" });
    expect(byId.shf_3).toMatchObject({ state: "finding", scribe: null });
  });

  it("lists the regular scribe's time off, pending and approved, never the reason", async () => {
    const s = (await call("ma", "GET", "/provider-portal/mine/schedule")).json;
    expect(s.timeOff.map((x: { id: string; state: string }) => [x.id, x.state])).toEqual([
      ["tor_sam", "approved"],
      ["tor_sam2", "pending"],
    ]);
    expect(s.text ?? JSON.stringify(s)).not.toContain("private reason");
  });
});

describe("My scribes", () => {
  it("shows full name, work email and phone, hiding a phone the scribe hid", async () => {
    const list = (await call("ma", "GET", "/provider-portal/mine/scribes")).json as { id: string; phone: string | null; workEmail: string; providers: { regular: boolean }[] }[];
    expect(list.map((s) => s.id).sort()).toEqual(["scr_kim", "scr_sam"]);
    const sam = list.find((s) => s.id === "scr_sam")!;
    expect(sam).toMatchObject({ name: "Sam Rivera", workEmail: "sam@w.test", phone: "305-555-0100" });
    expect(sam.providers[0]!.regular).toBe(true);
    expect(list.find((s) => s.id === "scr_kim")!.phone).toBeNull();
    expect(JSON.stringify(list)).not.toContain("Jo Park");
  });

  it("serves photos only for their own scribes", async () => {
    expect((await call("ma", "GET", "/provider-portal/photos/scr_jo")).status).toBe(404);
  });
});

describe("requests", () => {
  it("turns a request into a Task for the provider's Chief Scribe, and shows our reply", async () => {
    const res = await call("ma", "POST", "/provider-portal/mine/requests", { providerId: "prv_lin", kind: "off", fromDate: addDays(today, 1), toDate: addDays(today, 3), details: "Conference" });
    expect(res.status).toBe(201);
    const task = await t.DB.prepare("SELECT * FROM tasks WHERE source = 'provider_portal'").first<{ assigned_to: string; title: string; details: string; provider_id: string }>();
    expect(task).toMatchObject({ assigned_to: "usr_chief", provider_id: "prv_lin" });
    expect(task!.title).toContain("Dr. Lin: I'm off");
    // Three scheduled shifts in that range (the open one included; the draft is not).
    expect(task!.details.match(/^- /gm)?.length).toBe(3);

    expect((await call("chief", "GET", "/provider-portal/providers/prv_lin/requests")).json[0]).toMatchObject({ kind: "off", status: "received", createdByName: "Maria Assistant" });
    expect((await call("chief", "PATCH", `/provider-portal/providers/prv_lin/requests/${res.json.id}`, { status: "done", reply: "Cancelled those days for you." })).status).toBe(200);
    expect((await call("ma", "GET", "/provider-portal/mine/requests")).json[0]).toMatchObject({ status: "done", reply: "Cancelled those days for you." });
    const email = await t.DB.prepare("SELECT * FROM email_outbox WHERE kind = 'provider_portal' AND to_email = 'ma@clinic.test'").first<{ body: string }>();
    expect(email!.body).toContain("Cancelled those days for you.");
    expect((await t.DB.prepare("SELECT status FROM tasks WHERE source = 'provider_portal'").first<{ status: string }>())!.status).toBe("done");
  });

  it("refuses a provider the login isn't linked to", async () => {
    expect((await call("ma", "POST", "/provider-portal/mine/requests", { providerId: "prv_patel", kind: "other", details: "Hi" })).status).toBe(404);
  });

  it("refuses patient information", async () => {
    expect((await call("ma", "POST", "/provider-portal/mine/requests", { providerId: "prv_lin", kind: "other", details: "Patient MRN 12345678 needs a note" })).status).toBe(422);
  });

  it("sends a concern to the client's Concerns list and a compliment to the scribe", async () => {
    expect((await call("ma", "POST", "/provider-portal/mine/feedback", { providerId: "prv_lin", kind: "concern", scribeId: "scr_sam", message: "Notes were late on Tuesday." })).status).toBe(201);
    expect(await t.DB.prepare("SELECT client_id, source, provider_id FROM client_concerns").first()).toMatchObject({ client_id: "cli_um", source: "client", provider_id: "prv_lin" });
    expect((await call("ma", "POST", "/provider-portal/mine/feedback", { providerId: "prv_lin", kind: "compliment", scribeId: "scr_sam", message: "Sam is great." })).status).toBe(201);
    expect(await t.DB.prepare("SELECT scribe_id, from_name FROM kudos").first()).toMatchObject({ scribe_id: "scr_sam", from_name: "Maria Assistant (Dr. Lin's team)" });
    expect((await call("ma", "POST", "/provider-portal/mine/feedback", { providerId: "prv_lin", kind: "compliment", scribeId: "scr_jo", message: "Hi" })).status).toBe(404);
  });
});

describe("logins and email sign-in", () => {
  it("lets senior roles invite, and not Chief Scribes", async () => {
    expect((await call("chief", "POST", "/provider-portal/providers/prv_lin/logins", { name: "Dr. Lin", email: "lin@clinic.test", providerIds: ["prv_lin"] })).status).toBe(403);
    const res = await call("senior", "POST", "/provider-portal/providers/prv_lin/logins", { name: "Dr. Lin", email: "lin@clinic.test", providerIds: ["prv_lin"] });
    expect(res.status).toBe(201);
    expect(res.json).toMatchObject({ email: "lin@clinic.test", providers: [{ id: "prv_lin" }], hasSignedIn: false });
    expect((await call("am", "POST", "/provider-portal/providers/prv_lin/logins", { name: "Someone", email: "sam@w.test", providerIds: ["prv_lin"] })).status).toBe(409);
  });

  it("emails a one-time link that signs in once", async () => {
    const ask = await raw("/auth/email-link", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "ip-1" }, body: JSON.stringify({ email: "lin@clinic.test" }) });
    expect(ask.json).toEqual({ ok: true });
    const email = await t.DB.prepare("SELECT body FROM email_outbox WHERE kind = 'sign_in_link' AND to_email = 'lin@clinic.test'").first<{ body: string }>();
    const token = email!.body.match(/\/sign-in\/link#(\S+)/)![1]!;
    const redeem = () => raw("/auth/email-link/redeem", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "ip-1" }, body: JSON.stringify({ token }) });
    const first = await redeem();
    expect(first.status).toBe(200);
    expect(first.res.headers.get("set-cookie")).toContain("so_session=");
    expect((await redeem()).status).toBe(400);
  });

  it("answers the same for an unknown email and sends nothing to managers", async () => {
    for (const email of ["nobody@x.test", "am@x.test"]) {
      expect((await raw("/auth/email-link", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "ip-2" }, body: JSON.stringify({ email }) })).json).toEqual({ ok: true });
    }
    expect((await t.DB.prepare("SELECT COUNT(*) AS n FROM email_outbox WHERE kind = 'sign_in_link' AND to_email IN ('nobody@x.test', 'am@x.test')").first<{ n: number }>())!.n).toBe(0);
  });

  it("removing the last provider removes the login and signs them out", async () => {
    const logins = (await call("am", "GET", "/provider-portal/providers/prv_lin/logins")).json as { userId: string; email: string }[];
    const ma = logins.find((l) => l.email === "ma@clinic.test")!;
    expect((await call("am", "DELETE", `/provider-portal/providers/prv_lin/logins/${ma.userId}`)).status).toBe(204);
    expect((await call("ma", "GET", "/provider-portal/mine/schedule")).status).toBe(401);
  });
});
