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

/** Just enough of an R2 bucket for put/get/delete. */
function fakeBucket() {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    async put(key: string, body: ReadableStream) {
      files.set(key, new Uint8Array(await new Response(body).arrayBuffer()));
    },
    async get(key: string) {
      const b = files.get(key);
      return b ? { body: new Response(b).body } : null;
    },
    async delete(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) files.delete(k);
    },
  };
}

async function call(who: keyof typeof WHO, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { authorization: `Bearer tok-${who}` } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)["content-type"] = "application/json";
  }
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, json: json as any };
}
const form = (f: Record<string, string | File>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(f)) fd.append(k, v);
  return fd;
};
const notes = async (userId: string) =>
  (await t.DB.prepare("SELECT kind, title FROM notifications WHERE user_id = ? ORDER BY created_at").bind(userId).all<{ kind: string; title: string }>()).results;
const today = new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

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
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, 'usr_sam')`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_sam', 'div_n')`,
    `INSERT INTO requirement_types (id, org_id, name, renewal_months, remind_days_before, required_for_start) VALUES ('rqt_badge', 'org_a', 'Site badge', 12, 30, 1)`,
    `INSERT INTO requirement_types (id, org_id, name, renewal_months, remind_days_before, required_for_start, worker_may_add) VALUES ('rqt_tb', 'org_a', 'TB test', 12, 30, 1, 1)`,
    `INSERT INTO requirement_types (id, org_id, name, renewal_months, remind_days_before, required_for_start, worker_may_add, upload_required) VALUES ('rqt_bls', 'org_a', 'BLS card', 24, 60, 0, 1, 1)`,
    `INSERT INTO attendance_settings (org_id, requirements_seeded) VALUES ('org_a', 1)`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("credentials", () => {
  it("keeps types managers-only unless workers may add them", async () => {
    const res = await call("sam", "POST", "/portal/credentials", form({ typeId: "rqt_badge", completedOn: daysAgo(3) }));
    expect(res.status).toBe(403);
    expect(res.json.error).toBe("managers_only");
  });

  it("says uploads are off when a document is needed and there is no file storage", async () => {
    const list = await call("sam", "GET", "/portal/credentials");
    expect(list.json.uploadsOn).toBe(false);
    const res = await call("sam", "POST", "/portal/credentials", form({ typeId: "rqt_bls", completedOn: daysAgo(3) }));
    expect(res.status).toBe(503);
    expect(res.json.error).toBe("uploads_off");
  });

  it("takes a dates-only entry that doesn't count until a manager in the scribe's division approves it", async () => {
    const sent = await call("sam", "POST", "/portal/credentials", form({ typeId: "rqt_tb", completedOn: daysAgo(10) }));
    expect(sent.status).toBe(201);
    const mine = (await call("sam", "GET", "/portal/credentials")).json.credentials.find((c: any) => c.typeId === "rqt_tb");
    expect(mine.state).toBe("missing");
    expect(mine.pending.completedOn).toBe(daysAgo(10));
    // The People view counts it as waiting, not as on file.
    const due = (await call("senior", "GET", "/people/requirements")).json.due.find((r: any) => r.typeId === "rqt_tb");
    expect(due.state).toBe("missing");
    expect(due.pendingSubmissionId).toBe(sent.json.id);

    expect((await notes("usr_north")).some((n) => n.kind === "credential_submitted")).toBe(true);
    expect((await notes("usr_south")).some((n) => n.kind === "credential_submitted")).toBe(false);
    expect((await call("south", "GET", "/credentials/submissions")).json).toEqual([]);
    expect((await call("south", "POST", `/credentials/submissions/${sent.json.id}/approve`)).status).toBe(403);

    const list = (await call("north", "GET", "/credentials/submissions")).json;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ scribeName: "Sam Rivera", typeName: "TB test", current: { state: "missing" } });
    expect((await call("north", "POST", `/credentials/submissions/${sent.json.id}/approve`)).status).toBe(200);
    expect((await call("senior", "POST", `/credentials/submissions/${sent.json.id}/approve`)).status).toBe(409);

    const after = (await call("sam", "GET", "/portal/credentials")).json.credentials.find((c: any) => c.typeId === "rqt_tb");
    expect(after.state).toBe("ok");
    expect(after.pending).toBeNull();
    expect(after.expiresOn > today).toBe(true);
    expect((await notes("usr_sam")).some((n) => n.kind === "credential_decided" && n.title.includes("approved"))).toBe(true);
  });

  it("refuses dates in the future or already expired", async () => {
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    expect((await call("sam", "POST", "/portal/credentials", form({ typeId: "rqt_tb", completedOn: future }))).json.error).toBe("date_in_future");
    expect((await call("sam", "POST", "/portal/credentials", form({ typeId: "rqt_tb", completedOn: daysAgo(400) }))).json.error).toBe("already_expired");
  });

  it("stores a document, shows it to the approving manager, and drops it when declined", async () => {
    const bucket = fakeBucket();
    env = { ...env, DOCS: bucket } as unknown as Bindings;
    const file = new File([new Uint8Array([37, 80, 68, 70])], "bls card.pdf", { type: "application/pdf" });
    expect((await call("sam", "POST", "/portal/credentials", form({ typeId: "rqt_bls", completedOn: daysAgo(5), file }))).json.error).toBe("no_patient_info_not_confirmed");
    const sent = await call("sam", "POST", "/portal/credentials", form({ typeId: "rqt_bls", completedOn: daysAgo(5), file, noPatientInfo: "true" }));
    expect(sent.status).toBe(201);
    expect(bucket.files.size).toBe(1);
    const doc = await call("north", "GET", `/credentials/submissions/${sent.json.id}/file`);
    expect(doc.status).toBe(200);
    expect((await call("south", "GET", `/credentials/submissions/${sent.json.id}/file`)).status).toBe(404);

    expect((await call("north", "POST", `/credentials/submissions/${sent.json.id}/deny`, { reason: "The photo is blurry" })).status).toBe(200);
    expect(bucket.files.size).toBe(0);
    const mine = (await call("sam", "GET", "/portal/credentials")).json.credentials.find((c: any) => c.typeId === "rqt_bls");
    expect(mine.declined.reason).toBe("The photo is blurry");

    // A second try replaces nothing until approved, then its document is on file.
    const again = await call("sam", "POST", "/portal/credentials", form({ typeId: "rqt_bls", completedOn: daysAgo(5), file, noPatientInfo: "true" }));
    expect((await call("senior", "POST", `/credentials/submissions/${again.json.id}/approve`)).status).toBe(200);
    expect((await call("senior", "GET", "/credentials/scribes/scr_sam/rqt_bls/file")).status).toBe(200);
    const on = (await call("sam", "GET", "/portal/credentials")).json.credentials.find((c: any) => c.typeId === "rqt_bls");
    expect(on).toMatchObject({ state: "ok", hasDocument: true, declined: null });
  });

  it("lets the worker take back an entry still waiting", async () => {
    const sent = await call("sam", "POST", "/portal/credentials", form({ typeId: "rqt_tb", completedOn: daysAgo(1) }));
    expect((await call("sam", "DELETE", `/portal/credentials/submissions/${sent.json.id}`)).status).toBe(204);
    expect((await call("sam", "DELETE", `/portal/credentials/submissions/${sent.json.id}`)).status).toBe(404);
  });

  it("edits a type's switches without resetting the others", async () => {
    expect((await call("senior", "PATCH", "/people/requirement-types/rqt_bls", { name: "BLS" })).status).toBe(200);
    const bls = (await call("senior", "GET", "/people/requirements")).json.types.find((x: any) => x.id === "rqt_bls");
    expect(bls).toMatchObject({ name: "BLS", uploadRequired: true, workerMayAdd: true });
  });

  it("imports credential dates next to the staff list, keeping a later date Roster already has", async () => {
    const rows = [
      ["Name", "Email", "Site badge", "TB test", "TB test expires"],
      ["Sam Rivera", "sam@w.test", "1/15/2026", daysAgo(400), ""],
      ["New Person", "new@w.test", "2026-02-01", "not a date", ""],
    ];
    const mapping = { name: 0, email: 1, "cred:rqt_badge": 2, "cred:rqt_tb": 3, "credx:rqt_tb": 4 };
    const plan = await call("senior", "POST", "/import/preview", { kind: "employees", rows, mapping });
    expect(plan.status).toBe(200);
    const sam = plan.json.rows.find((r: any) => r.label === "Sam Rivera");
    expect(sam.action).toBe("update");
    expect(sam.detail).toContain("Site badge");
    expect(sam.detail).not.toContain("TB test");
    const added = plan.json.rows.find((r: any) => r.label === "New Person");
    expect(added.detail).toContain("Site badge dates");
    expect(added.detail).toContain(`couldn't read`);
    expect((await call("senior", "POST", "/import", { kind: "employees", rows, mapping })).status).toBe(200);
    const badge = await t.DB.prepare("SELECT completed_on, expires_on, source FROM scribe_requirements WHERE scribe_id = 'scr_sam' AND type_id = 'rqt_badge'").first<any>();
    expect(badge).toEqual({ completed_on: "2026-01-15", expires_on: "2027-01-15", source: "import" });
  });
});
