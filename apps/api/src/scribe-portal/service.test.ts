import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { runPortalNudges, runWeeklyScheduleEmails, weeklyEmailText } from "./cron";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const WHO = { senior: "usr_senior", north: "usr_north", south: "usr_south", ana: "usr_ana", sam: "usr_sam" } as const;
const H = 3_600_000;
const iso = (offsetH: number) => new Date(Date.now() + offsetH * H).toISOString();

async function call(who: keyof typeof WHO | null, method: string, path: string, body?: unknown) {
  const init: RequestInit = { method, headers: { ...(who ? { authorization: `Bearer tok-${who}` } : {}), "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787/api${path}`, init), env, ctx);
  const type = res.headers.get("content-type") ?? "";
  const text = type.startsWith("image/") ? "" : await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, type };
}
const all = async <T,>(sql: string, ...binds: unknown[]) => (await t.DB.prepare(sql).bind(...binds).all<T>()).results;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const rows = [
    `INSERT INTO orgs (id, name) VALUES ('org_a', 'A')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_senior', 'org_a', 's@x.test', 'Senior', 'senior_chief')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_north', 'org_a', 'n@x.test', 'Chief North', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_south', 'org_a', 'so@x.test', 'Chief South', 'chief_scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_ana', 'org_a', 'ana@x.test', 'Ana Lopez', 'scribe')`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_a', 'sam@x.test', 'Sam Rivera', 'scribe')`,
    `INSERT INTO divisions (id, org_id, name) VALUES ('div_n', 'org_a', 'North'), ('div_s', 'org_a', 'South')`,
    `INSERT INTO manager_divisions (user_id, division_id) VALUES ('usr_north', 'div_n'), ('usr_south', 'div_s')`,
    `INSERT INTO sites (id, org_id, name, timezone) VALUES ('site_1', 'org_a', 'North Clinic', 'America/New_York')`,
    `INSERT INTO providers (id, org_id, name, division_id) VALUES ('prv_1', 'org_a', 'Dr. Lin', 'div_n'), ('prv_2', 'org_a', 'Dr. Park', 'div_n')`,
    `INSERT INTO scribes (id, org_id, name, work_email, personal_email, active, user_id) VALUES ('scr_ana', 'org_a', 'Ana Lopez', 'ana@w.test', 'ana@home.test', 1, 'usr_ana')`,
    `INSERT INTO scribes (id, org_id, name, work_email, active, user_id, last_day_available, lda_confirmed_at) VALUES ('scr_sam', 'org_a', 'Sam Rivera', 'sam@w.test', 1, 'usr_sam', '2099-01-15', '2026-12-01T00:00:00Z')`,
    `INSERT INTO scribe_divisions (scribe_id, division_id) VALUES ('scr_ana', 'div_n'), ('scr_sam', 'div_n')`,
    // Ana worked with Dr. Lin yesterday; Sam has an upcoming shift with Dr. Lin. Nobody has worked with Dr. Park.
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_a', 'org_a', 'prv_1', 'site_1', 'scr_ana', '${iso(-30)}', '${iso(-22)}', 'assigned')`,
    `INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_s', 'org_a', 'prv_1', 'site_1', 'scr_sam', '${iso(20)}', '${iso(28)}', 'assigned')`,
    `INSERT INTO attendance_records (id, org_id, shift_id, scribe_id, clock_in_at, clock_out_at) VALUES ('att_a', 'org_a', 'shf_a', 'scr_ana', '${iso(-30)}', '${iso(-22.5)}')`,
  ];
  for (const r of rows) await t.DB.prepare(r).run();
  for (const [who, userId] of Object.entries(WHO)) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(`tok-${who}`), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(async () => t?.dispose());

describe("provider handoff notes (POR1)", () => {
  it("lets a scribe who worked with the provider write a tip that the next scribe sees", async () => {
    expect((await call("ana", "PUT", "/portal/hub/handoff/prv_1", { body: "Likes HPI in bullets; reviews notes at lunch." })).status).toBe(200);
    expect((await call("ana", "PUT", "/portal/hub/handoff/prv_1", { body: "Patient MRN 12345678 was difficult" })).status).toBe(422);
    // Never worked with Dr. Park: refused.
    expect((await call("ana", "PUT", "/portal/hub/handoff/prv_2", { body: "Something useful here" })).status).toBe(404);
    const seen = await call("sam", "GET", "/portal/hub/handoff?providerId=prv_1");
    expect(seen.json).toHaveLength(1);
    expect(seen.json[0]).toMatchObject({ authorName: "Ana", mine: false, hidden: false });
  });
  it("lets the provider's chief hide a tip; other chiefs can't", async () => {
    const list = await call("north", "GET", "/scribe-portal/handoff");
    expect(list.json[0].authorName).toBe("Ana Lopez");
    expect((await call("south", "GET", "/scribe-portal/handoff")).json).toEqual([]);
    expect((await call("south", "POST", `/scribe-portal/handoff/${list.json[0].id}/hide`)).status).toBe(404);
    expect((await call("north", "POST", `/scribe-portal/handoff/${list.json[0].id}/hide`)).status).toBe(204);
    expect((await call("sam", "GET", "/portal/hub/handoff?providerId=prv_1")).json).toEqual([]);
    // The author still sees it, marked hidden; editing doesn't un-hide it.
    await call("ana", "PUT", "/portal/hub/handoff/prv_1", { body: "Reviews notes at lunch." });
    const mine = await call("ana", "GET", "/portal/hub/handoff/mine");
    expect(mine.json[0].note).toMatchObject({ hidden: true, body: "Reviews notes at lunch." });
  });
});

describe("document centre (POR5)", () => {
  it("senior roles add links and pages; scribes read them; notices link them", async () => {
    expect((await call("north", "POST", "/scribe-portal/documents", { kind: "link", title: "Handbook", category: "handbook", url: "https://example.com/h" })).status).toBe(403);
    const link = await call("senior", "POST", "/scribe-portal/documents", { kind: "link", title: "Handbook", category: "handbook", url: "https://example.com/h" });
    expect(link.status).toBe(201);
    const page = await call("senior", "POST", "/scribe-portal/documents", { kind: "page", title: "Clocking in", category: "workday", body: "Open Workday, tap Time, then Check in." });
    const list = await call("ana", "GET", "/portal/hub/library");
    expect(list.json.map((d: { title: string }) => d.title).sort()).toEqual(["Clocking in", "Handbook"]);
    expect(list.json.find((d: { title: string }) => d.title === "Clocking in").body).toBeUndefined();
    expect((await call("ana", "GET", `/portal/hub/library/${page.json.id}`)).json.body).toContain("Check in");
    const notice = await call("senior", "POST", "/messages/notices", { title: "New handbook", body: "Please read it.", segment: { kind: "all" }, requireAck: false, documentId: link.json.id });
    expect(notice.status).toBe(201);
    const mine = await call("ana", "GET", "/notices/mine");
    expect(mine.json[0].document).toEqual({ id: link.json.id, title: "Handbook" });
    expect((await call("senior", "DELETE", `/scribe-portal/documents/${link.json.id}`)).status).toBe(204);
    expect((await call("ana", "GET", "/notices/mine")).json[0].document).toBeNull();
  });
});

describe("feedback (POR6)", () => {
  it("becomes a Task with the page and device", async () => {
    const res = await call("ana", "POST", "/portal/hub/feedback", {
      kind: "problem",
      message: "The pick up button spins",
      page: "/open-shifts",
      device: { userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0", screen: "390x844", language: "en-US", online: true, installed: false },
    });
    expect(res.status).toBe(201);
    const [task] = await all<{ source: string; title: string; details: string; scribe_id: string }>("SELECT source, title, details, scribe_id FROM tasks WHERE id = ?", res.json.id);
    expect(task).toMatchObject({ source: "feedback", scribe_id: "scr_ana" });
    expect(task!.details).toContain("Page: /open-shifts");
    expect(task!.details).toContain("Android 14 · Chrome 131");
  });
});

describe("monthly pulse (POR7)", () => {
  it("is answered once, stores only counts, and hides small groups", async () => {
    expect((await call("ana", "GET", "/portal/hub/pulse")).json).toMatchObject({ answered: false });
    expect((await call("ana", "POST", "/portal/hub/pulse", { score: 4 })).status).toBe(204);
    expect((await call("ana", "POST", "/portal/hub/pulse", { score: 5 })).status).toBe(409);
    expect((await call("ana", "GET", "/portal/hub/pulse")).json).toMatchObject({ answered: true });
    // Nothing ties a score to a scribe: tallies have no scribe, responders have no score, and the Activity Log has nothing.
    expect(await all("SELECT division_id, score, count FROM pulse_tallies ORDER BY division_id")).toEqual([
      { division_id: "*", score: 4, count: 1 },
      { division_id: "div_n", score: 4, count: 1 },
    ]);
    expect(await all("SELECT * FROM activity_log WHERE summary LIKE '%pulse%' OR action LIKE '%pulse%'")).toEqual([]);
    const res = await call("senior", "GET", "/scribe-portal/pulse");
    expect(res.json[0].groups[0]).toMatchObject({ name: "Everyone", responses: 1, average: null, counts: null });
    expect((await call("south", "GET", "/scribe-portal/pulse")).json[0].groups.map((g: { name: string }) => g.name)).toEqual(["Everyone"]);
  });
});

describe("exit survey (POR8)", () => {
  it("shows once an LDA is confirmed, takes three answers, and only senior roles read them", async () => {
    expect((await call("ana", "GET", "/portal/hub/exit-survey")).json.due).toBe(false);
    expect((await call("ana", "POST", "/portal/hub/exit-survey", { declined: true })).status).toBe(409);
    expect((await call("sam", "GET", "/portal/hub/exit-survey")).json).toEqual({ due: true, lastDayAvailable: "2099-01-15" });
    expect((await call("sam", "POST", "/portal/hub/exit-survey", { declined: false, reason: "school", recommend: 4, change: "More notice on schedule changes" })).status).toBe(204);
    expect((await call("sam", "GET", "/portal/hub/exit-survey")).json.due).toBe(false);
    expect((await call("north", "GET", "/scribe-portal/exit-surveys")).status).toBe(403);
    const s = await call("senior", "GET", "/scribe-portal/exit-surveys");
    expect(s.json).toMatchObject({ answered: 1, declined: 0, averageRecommend: 4, reasons: [{ reason: "school", count: 1 }] });
    // The client wall (docs/adr/0035): a Senior Chief limited to another Client doesn't see North's answers or photos.
    await t.DB.batch([
      t.DB.prepare(`INSERT INTO clients (id, org_id, name) VALUES ('cl_1', 'org_a', 'Uni'), ('cl_2', 'org_a', 'Health')`),
      t.DB.prepare(`UPDATE divisions SET client_id = 'cl_1' WHERE id = 'div_n'`),
      t.DB.prepare(`INSERT INTO manager_clients (user_id, client_id) VALUES ('usr_senior', 'cl_2')`),
    ]);
    expect((await call("senior", "GET", "/scribe-portal/exit-surveys")).json).toMatchObject({ answered: 0 });
    expect((await call("senior", "GET", "/scribe-portal/pulse")).json[0].groups.map((g: { name: string }) => g.name)).toEqual(["Everyone"]);
    expect((await call("senior", "GET", "/photos/scr_sam")).status).toBe(404);
    await t.DB.batch([
      t.DB.prepare(`DELETE FROM manager_clients`),
      t.DB.prepare(`UPDATE divisions SET client_id = NULL`),
      t.DB.prepare(`DELETE FROM clients`),
    ]);
  });
});

describe("work history (POR10) and pay calendar (POR12)", () => {
  it("lists my worked shifts with clocked hours", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    const res = await call("ana", "GET", `/portal/hub/history?from=${from}&to=${today}`);
    expect(res.json.rows).toHaveLength(1);
    expect(res.json.rows[0]).toMatchObject({ providerName: "Dr. Lin", scheduledHours: 8, clockedHours: 7.5 });
    // Sam's shift hasn't happened yet.
    expect((await call("sam", "GET", `/portal/hub/history?from=${from}&to=${today}`)).json.rows).toEqual([]);
    expect((await call("ana", "GET", "/portal/hub/history?from=2024-01-01&to=2026-12-31")).status).toBe(400);
  });
  it("gives pay periods with cutoffs and pay dates", async () => {
    const res = await call("ana", "GET", "/portal/hub/pay-calendar");
    expect(res.json.payDayOffset).toBe(6);
    expect(res.json.periods.filter((p: { current: boolean }) => p.current)).toHaveLength(1);
  });
});

describe("profile photos (POR11)", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  it("saves a small image and serves it to colleagues and managers", async () => {
    const res = await call("ana", "PUT", "/portal/hub/photo", { dataUrl: png });
    expect(res.json.photoUrl).toMatch(/^\/api\/photos\/scr_ana\?v=/);
    expect((await call("sam", "GET", "/photos/scr_ana")).type).toBe("image/png");
    expect((await call("north", "GET", "/photos/scr_ana")).status).toBe(200);
    expect((await call("ana", "PUT", "/portal/hub/photo", { dataUrl: "data:text/html;base64,PGI+" })).status).toBe(400);
    const dir = await call("sam", "GET", "/portal/directory");
    expect(dir.json.find((r: { id: string }) => r.id === "scr_ana").photoUrl).toMatch(/^\/api\/photos\/scr_ana/);
  });
  it("lets a chief who manages the scribe remove it", async () => {
    expect((await call("south", "DELETE", "/scribe-portal/photos/scr_ana")).status).toBe(403);
    expect((await call("north", "DELETE", "/scribe-portal/photos/scr_ana")).status).toBe(204);
    expect((await call("sam", "GET", "/photos/scr_ana")).status).toBe(404);
  });
});

describe("Sunday schedule email (POR2)", () => {
  it("writes the week in plain lines", () => {
    const text = weeklyEmailText("Ana Lopez", "Dec 21 – Dec 27", [{ startsAt: "2026-12-21T13:00:00Z", endsAt: "2026-12-21T21:00:00Z", timezone: "America/New_York", providerName: "Dr. Lin", siteName: "North Clinic", remote: false }], "https://roster.test");
    expect(text.subject).toBe("Your shifts this week (Dec 21 – Dec 27)");
    expect(text.body).toContain("Hi Ana,");
    expect(text.body).toContain("Dr. Lin · North Clinic");
    expect(text.body).toContain("Sunday schedule email");
  });
  it("sends on Sunday evening only to scribes with shifts who haven't opted out, once", async () => {
    // Sunday 2026-12-20, 6 pm New York.
    const sunday = new Date("2026-12-20T23:00:00Z");
    await t.DB.prepare(`INSERT INTO shifts (id, org_id, provider_id, site_id, scribe_id, starts_at, ends_at, status) VALUES ('shf_w', 'org_a', 'prv_1', 'site_1', 'scr_ana', '2026-12-22T13:00:00Z', '2026-12-22T21:00:00Z', 'assigned')`).run();
    await runWeeklyScheduleEmails(env, new Date("2026-12-20T20:00:00Z")); // 3 pm: too early
    expect(await all("SELECT * FROM email_outbox WHERE kind = 'weekly_schedule'")).toEqual([]);
    expect((await call("ana", "PUT", "/portal/hub/weekly-email", { off: true })).status).toBe(204);
    await runWeeklyScheduleEmails(env, sunday);
    expect(await all("SELECT * FROM email_outbox WHERE kind = 'weekly_schedule'")).toEqual([]);
    await call("ana", "PUT", "/portal/hub/weekly-email", { off: false });
    await runWeeklyScheduleEmails(env, sunday);
    await runWeeklyScheduleEmails(env, new Date("2026-12-21T00:00:00Z"));
    const sent = await all<{ to_email: string; dedupe_key: string }>("SELECT to_email, dedupe_key FROM email_outbox WHERE kind = 'weekly_schedule'");
    expect(sent).toEqual([{ to_email: "ana@home.test", dedupe_key: "weekly_schedule:scr_ana:2026-12-21" }]);
  });
});

describe("nudges", () => {
  it("asks the pulse on the 1st and the exit survey once", async () => {
    await runPortalNudges(env, new Date("2027-01-01T16:00:00Z"));
    await runPortalNudges(env, new Date("2027-01-01T17:00:00Z"));
    const rows = await all<{ kind: string; n: number }>("SELECT kind, count(*) AS n FROM notifications WHERE kind IN ('pulse', 'exit_survey') GROUP BY kind ORDER BY kind");
    // Pulse to Ana and Sam; Sam already answered his exit survey, so none.
    expect(rows).toEqual([{ kind: "pulse", n: 2 }]);
  });
});
