/**
 * Tenant isolation (SAA7, docs/adr/0016; company wall, docs/adr/0069): no company can ever read
 * or change another company's data. Two companies get the same demo data under different ids,
 * plus one marked row in every company-owned table (test/org-fill.ts: ids and text carry
 * "mka_" / "mkb_"). Then, signed in as each kind of user in company A, every API route is called:
 * with company B's ids wherever a route takes an id, and writes once empty and once with B's ids
 * in the body. No answer may contain a company B id or marker; company B's data must be
 * byte-for-byte unchanged; no company A row may point at company B data; and every live update
 * goes to company A's hub only. New routes and new tables are covered automatically.
 */
import { vi } from "vitest";
/** Every company a live update or live socket was sent to, and the chat channels a socket was told about. */
const live = vi.hoisted(() => ({ orgs: [] as string[], channels: [] as string[], payloads: [] as string[] }));
vi.mock("../live/hub", () => ({
  LIVE_USER: "x-roster-live-user",
  LIVE_NAME: "x-roster-live-name",
  LIVE_CHANNELS: "x-roster-live-channels",
  emitLive: async (_env: unknown, orgId: string, event: unknown) => void (live.orgs.push(orgId), live.payloads.push(JSON.stringify(event))),
  emitChat: async (_env: unknown, orgId: string, channelId: string, data: unknown) => void (live.orgs.push(orgId), live.payloads.push(channelId + JSON.stringify(data))),
  syncLiveChannels: async (_env: unknown, orgId: string, _user: string, channels: string[]) => void (live.orgs.push(orgId), live.channels.push(...channels)),
  hubFor: (_env: unknown, orgId: string) => ({
    fetch: async (req: Request) => {
      live.orgs.push(orgId);
      live.channels.push(...(req.headers.get("x-roster-live-channels") ?? "").split(",").filter(Boolean));
      return new Response(null, { status: 426 });
    },
  }),
  LiveHub: class {},
}));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { dumpDatabase } from "../ops/backup";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "./d1";
import { fillCompany } from "./org-fill";

const PREFIXES = ["org", "div", "pat", "prv", "scr", "shf", "site", "usr", "tsk", "act", "ntf", "tor", "tcc", "doc", "eml", "tpl", "err"];
const toB = (sql: string) =>
  sql
    .replace(new RegExp(`'(${PREFIXES.join("|")})_([A-Za-z0-9_]+)'`, "g"), "'$1_b_$2'")
    .replace(/@scribeamerica\.com/g, "@other-team.test")
    .replace(/@example\.com/g, "@other-team.example")
    .replace(/Demo scribe team/g, "Other Team B");
const A = "org_demo";
// TODO(M7, companies with or without clients): once the Client level can be removed, seed company B as
// an in-house company (no Client level) so the wall is proven for both shapes. Main can't remove it yet.
const B = "org_b_demo";
/** Company B's marked rows: ids and text all start with this. */
const MARK_B = /mkb_[A-Za-z0-9_]+/g;
const B_ID = new RegExp(`\\b(?:${PREFIXES.join("|")})_b_[A-Za-z0-9_]+`, "g");

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const tokens: Record<string, string> = {};
let bIds: string[] = [];
/** Company B's marked row per table (test/org-fill.ts). */
let bRows = new Map<string, string>();

async function exec(sql: string) {
  for (const line of sql.split("\n").filter((l) => l.trim() && !l.startsWith("--"))) await t.DB.prepare(line).run();
}

/** Extra rows the seed doesn't make: a Scribe login and the other kinds of user. */
function extras(): string {
  return [
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_scribe1', 'org_demo', 'sam.rivera@scribeamerica.com', 'Sam Rivera', 'scribe');`,
    `UPDATE scribes SET user_id = 'usr_scribe1' WHERE id = 'scr_1';`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_demo', 'sam@scribeamerica.com', 'Demo Account Manager', 'account_manager');`,
    `INSERT INTO tasks (id, org_id, title, status, source) VALUES ('tsk_1', 'org_demo', 'Call Dr. Lin', 'open', 'manual');`,
    `INSERT INTO activity_log (id, org_id, actor_type, actor_name, action, entity_type, summary) VALUES ('act_1', 'org_demo', 'system', 'Roster', 'x', 'other', 'Something happened');`,
    `INSERT INTO notifications (id, org_id, user_id, kind, title) VALUES ('ntf_1', 'org_demo', 'usr_admin', 'shift_added', 'Hello');`,
    `INSERT INTO time_off_requests (id, org_id, scribe_id, start_date, end_date, notice, status) VALUES ('tor_1', 'org_demo', 'scr_1', '2027-03-01', '2027-03-03', 'advance', 'approved');`,
    `INSERT INTO time_card_corrections (id, org_id, scribe_id, site_timezone, work_date, scheduled_start, scheduled_end, clock_in, clock_out, reason, period_start, period_end) VALUES ('tcc_1', 'org_demo', 'scr_1', 'America/New_York', '2026-12-10', '08:00', '16:00', '08:00', '17:15', 'stayed_late', '2026-12-06', '2026-12-19');`,
    `INSERT INTO feature_flags (org_id, flag, division_id, enabled) VALUES ('org_demo', 'session_controls', 'div_north', 0);`,
    `INSERT INTO ops_errors (id, org_id, "where", message, signature, last_at) VALUES ('err_1', 'org_demo', 'api GET /x', 'boom', 'sig_' || 'org_demo', '2026-12-17T00:00:00Z');`,
  ].join("\n");
}

/** Logins that point at marked rows, so they exist only after fillCompany(). */
function markedLogins(org: string, mark: string, usr: string): string {
  return [
    `INSERT INTO users (id, org_id, email, name, role, client_id) VALUES ('${usr}_client', '${org}', '${mark}-client@marker.test', 'Client login', 'client', '${mark}_clients');`,
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('${usr}_provider', '${org}', '${mark}-provider@marker.test', 'Provider login', 'provider');`,
    `INSERT INTO provider_logins (user_id, provider_id, org_id) VALUES ('${usr}_provider', '${mark}_providers', '${org}');`,
  ].join("\n");
}

const WHO = [
  ["account manager", "usr_sam"],
  ["senior", "usr_admin"],
  ["chief", "usr_chief"],
  ["scribe", "usr_scribe1"],
  ["client", "usr_client"],
  ["provider", "usr_provider"],
] as const;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const seed = execFileSync("npx", ["tsx", join(__dirname, "../../scripts/seed.ts")], { encoding: "utf8" }) + "\n" + extras();
  await exec(seed);
  await exec(toB(seed));
  const a = await fillCompany(t.DB, A, "mka");
  const b = await fillCompany(t.DB, B, "mkb");
  expect([...a.skipped, ...b.skipped], "tables the marked rows couldn't fill").toEqual([]);
  bRows = b.ids;
  await exec(markedLogins(A, "mka", "usr"));
  await exec(markedLogins(B, "mkb", "usr_b"));
  for (const [who, userId] of WHO) {
    const token = `test-token-${who.replace(/ /g, "-")}`;
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(token), userId, Date.now() + 86_400_000, Date.now()).run();
    tokens[who] = token;
  }
  const dump = await dumpDatabase(t.DB, { orgId: B });
  bIds = [...new Set([...(dump.sql.match(B_ID) ?? []), ...bRows.values()])];
}, 300_000);
afterAll(() => t?.dispose());

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

async function call(who: string, method: string, path: string, body = "{}", headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  const init: RequestInit = { method, headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json", ...headers } };
  if (method !== "GET" && method !== "DELETE") init.body = body;
  const res = await app.fetch(new Request(`http://localhost:8787${path}`, init), env, ctx);
  return { status: res.status, body: await res.text() };
}

const LEGACY_KINDS: [RegExp, string][] = [[/shift|open-shift|portal/, "shf"], [/provider|document/, "prv"], [/scribe/, "scr"], [/site/, "site"], [/pattern/, "pat"], [/task/, "tsk"], [/division/, "div"], [/member|user/, "usr"], [/time-off/, "tor"], [/notification/, "ntf"]];
const snake = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1_$2").replace(/-/g, "_").toLowerCase();
const stem = (s: string) => snake(s).replace(/_?ids?$/, "").replace(/ies$/, "y").replace(/s$/, "");

/** Company B ids to try for one route parameter: marked rows of the tables it names, then seed ids of its kind. */
function paramCandidates(path: string, index: number): string[] {
  const segs = path.split("/");
  const param = segs[index]?.slice(1);
  const words = [stem(param ?? ""), stem(segs[index - 1] ?? "")].filter((w) => w && w !== "api");
  const marked = [...bRows].filter(([table]) => words.some((w) => table === w || table === `${w}s` || table.includes(w))).map(([, id]) => id);
  const kinds = LEGACY_KINDS.filter(([re]) => re.test(path)).map(([, k]) => k);
  const legacy = bIds.filter((id) => kinds.some((k) => id.startsWith(`${k}_b_`)));
  const pool = [...new Set([...marked.slice(0, 3), ...legacy.slice(0, 3)])];
  return pool.length ? pool : bIds.slice(0, 4);
}

/** Concrete paths for a route: up to 6, each parameter given a company B id. */
function pathsFor(path: string): string[] {
  const segs = path.split("/");
  const params = segs.map((s, i) => (s.startsWith(":") ? i : -1)).filter((i) => i >= 0);
  if (!params.length) return [path];
  const cands = new Map(params.map((i) => [i, paramCandidates(path, i)]));
  const n = Math.min(6, Math.max(...[...cands.values()].map((c) => c.length)));
  return Array.from({ length: n }, (_, k) => segs.map((s, i) => (cands.has(i) ? cands.get(i)![k % cands.get(i)!.length] : s.replace(/\{.*\}$/, ""))).join("/"));
}

/** A write body naming company B's records in every usual field (scribeId, shiftIds, ...). */
function bBody(): string {
  const body: Record<string, unknown> = { id: bIds[0] };
  for (const [table, id] of bRows) {
    const one = table.replace(/ies$/, "y").replace(/s$/, "").replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
    body[`${one}Id`] ??= id;
    body[`${one}Ids`] ??= [id];
  }
  for (const [re, k] of LEGACY_KINDS) void re, (body[`${k}LegacyId`] = bIds.find((id) => id.startsWith(`${k}_b_`)));
  // Plain fields most write forms need, so the request gets past validation to the id checks.
  const day = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  for (const k of ["title", "name", "details", "note", "notes", "text", "body", "reason", "message", "label", "summary", "goal"]) body[k] = "Isolation check";
  Object.assign(body, { date: day, startDate: day, endDate: day, dueDate: day, workDate: day, assignedTo: "usr_b_admin", ownerUserId: "usr_b_admin" });
  const shf = bIds.find((i) => i.startsWith("shf_b_"));
  const site = bIds.find((i) => i.startsWith("site_b_"));
  const prv = bIds.find((i) => i.startsWith("prv_b_"));
  const div = bIds.find((i) => i.startsWith("div_b_"));
  Object.assign(body, {
    scribeId: "scr_b_1", scribeIds: ["scr_b_1"], shiftId: shf, shiftIds: [shf], siteId: site, siteIds: [site], providerId: prv, providerIds: [prv],
    divisionId: div, divisionIds: [div], userId: "usr_b_admin", userIds: ["usr_b_admin"], trainerScribeId: "scr_b_2", traineeScribeId: "scr_b_1", toScribeId: "scr_b_2", fromScribeId: "scr_b_1",
    channelId: bRows.get("chat_channels"), typeId: bRows.get("requirement_types") ?? bRows.get("credential_types"), nodeId: bRows.get("org_nodes"), levelId: bRows.get("org_levels"), templateId: bRows.get("email_templates"), patternId: bRows.get("weekly_patterns"),
  });
  return JSON.stringify(body);
}

/** The same body naming company A's own records instead. */
const aBody = (b: string) => b.replace(/mkb_/g, "mka_").replace(/\b([a-z]+)_b_/g, "$1_");

/** Fields swapped one at a time to company B's record, in an otherwise valid company A body. */
const SWAP_KEYS = ["scribeId", "scribeIds", "shiftId", "shiftIds", "siteId", "siteIds", "providerId", "providerIds", "divisionId", "divisionIds", "userId", "userIds", "assignedTo", "ownerUserId", "clientId", "clientIds", "taskId", "channelId", "typeId", "patternId", "roleId", "nodeId", "levelId", "templateId", "trainerScribeId", "traineeScribeId", "toScribeId", "fromScribeId"];

function routeList() {
  const seen = new Set<string>();
  return app.routes
    .filter((r) => r.method !== "ALL" && r.path.startsWith("/api/") && !r.path.includes("*") && !r.path.includes("/public/"))
    .filter((r) => (seen.has(`${r.method} ${r.path}`) ? false : (seen.add(`${r.method} ${r.path}`), true)))
    // Local debugging only: ISOLATION_ROUTES=tasks pnpm vitest run src/test/tenant-isolation.test.ts
    .filter((r) => !process.env.ISOLATION_ROUTES || new RegExp(process.env.ISOLATION_ROUTES).test(r.path));
}

/** Company B ids or marked text in an answer that the caller didn't type into the URL or body itself. */
function leaked(body: string, supplied: Set<string>): string | undefined {
  const found = [...(body.match(B_ID) ?? []), ...(body.match(MARK_B) ?? [])];
  return found.find((id) => !supplied.has(id));
}

const strip = (sql: string) => sql.replace(/^-- Roster backup .*$/m, "");

describe("tenant isolation", () => {
  it("has company B data to protect in every company table", () => {
    expect(bIds.length).toBeGreaterThan(150);
    expect(bRows.size).toBeGreaterThan(150);
    if (!process.env.ISOLATION_ROUTES) expect(routeList().length).toBeGreaterThan(40);
  });

  for (const [who] of WHO) {
    it(`a ${who} in company A never sees or changes company B`, async () => {
      const before = strip((await dumpDatabase(t.DB, { orgId: B })).sql);
      live.orgs.length = 0;
      live.payloads.length = 0;
      const leaks: string[] = [];
      const statuses: Record<number, number> = {};
      // Ids this user typed into a URL or body may come back (e.g. in a "not found" or their own
      // Activity Log); only others count as leaks.
      const supplied = new Set<string>();
      const body = bBody();
      for (const id of body.match(B_ID) ?? []) supplied.add(id);
      for (const id of body.match(MARK_B) ?? []) supplied.add(id);
      for (const r of routeList()) {
        for (const p of pathsFor(r.path)) {
          for (const id of [...(p.match(B_ID) ?? []), ...(p.match(MARK_B) ?? [])]) supplied.add(id);
          const bodies = r.method === "GET" || r.method === "DELETE" ? ["{}"] : ["{}", body];
          for (const b of bodies) {
            const res = await call(who, r.method, p, b);
            statuses[res.status] = (statuses[res.status] ?? 0) + 1;
            const id = leaked(res.body, supplied);
            if (id) leaks.push(`${r.method} ${r.path} (${res.status}) returned ${id}`);
            if (p !== r.path && res.status >= 200 && res.status < 300 && r.method === "GET" && /"(name|title|email)"/.test(res.body) && (B_ID.test(res.body) || /mkb_/.test(res.body))) {
              leaks.push(`${r.method} ${p} answered ${res.status} with company B data`);
            }
            B_ID.lastIndex = 0;
          }
        }
      }
      const after = strip((await dumpDatabase(t.DB, { orgId: B })).sql);
      const aNow = strip((await dumpDatabase(t.DB, { orgId: A })).sql);
      // Rows in company A that point at company B (e.g. a Shift given B's Scribe). The Activity Log and
      // error log may quote what was asked for; anything else is a crossed wire.
      const crossed = aNow
        .split("\n")
        .filter((l) => !/^INSERT INTO "?(activity_log|ops_errors|page_views|feature_usage)"? /.test(l))
        .filter((l) => leaked(l, new Set()))
        .map((l) => `company A row points at company B: ${l.slice(0, 160)}`);
      const otherHubs = [...new Set(live.orgs)].filter((o) => o !== A).map((o) => `live update sent to company ${o}`);
      const livePayloads = live.payloads.filter((p) => leaked(p, supplied)).map((p) => `live update names company B: ${p.slice(0, 160)}`);
      // Sanity: the user really was signed in and reached real handlers.
      if (!process.env.ISOLATION_ROUTES) expect(statuses[200] ?? 0).toBeGreaterThan(5);
      expect([...leaks, ...crossed, ...otherHubs, ...livePayloads, ...(after === before ? [] : ["company B data changed"])]).toEqual([]);
    }, 900_000);
  }

  for (const who of ["senior", "account manager"] as const) {
    it(`a ${who} can't point company A's records at one of company B's`, async () => {
      // Each write is sent with a valid company A body, then once per field with just that field naming
      // company B's record (e.g. a Task linked to B's Scribe). Writes whose A body doesn't validate are skipped.
      const before = strip((await dumpDatabase(t.DB, { orgId: B })).sql);
      const bObj = JSON.parse(bBody()) as Record<string, unknown>;
      const aObj = JSON.parse(aBody(bBody())) as Record<string, unknown>;
      const supplied = new Set<string>([...JSON.stringify(bObj).matchAll(B_ID)].map((m) => m[0]).concat([...JSON.stringify(bObj).matchAll(MARK_B)].map((m) => m[0])));
      const leaks: string[] = [];
      let tried = 0;
      for (const r of routeList().filter((x) => x.method !== "GET")) {
        const p = r.path.replace(/:[A-Za-z]+(\{.*?\})?/g, (m) => (/scribe/i.test(m) ? "scr_1" : /shift/i.test(m) ? "shf_1" : "mka_x"));
        const base = await call(who, r.method, p, JSON.stringify(aObj));
        if (base.status === 400 || base.status === 422 || base.status === 404 || base.status === 403) continue;
        for (const k of SWAP_KEYS.filter((key) => key in bObj)) {
          tried++;
          const res = await call(who, r.method, p, JSON.stringify({ ...aObj, [k]: bObj[k] }));
          const id = leaked(res.body, supplied);
          if (id) leaks.push(`${r.method} ${r.path} with ${k} (${res.status}) returned ${id}`);
        }
      }
      const aNow = strip((await dumpDatabase(t.DB, { orgId: A })).sql);
      const crossed = aNow
        .split("\n")
        .filter((l) => !/^INSERT INTO "?(activity_log|ops_errors|page_views|feature_usage)"? /.test(l))
        .filter((l) => leaked(l, new Set()))
        .map((l) => `company A row points at company B: ${l.slice(0, 200)}`);
      const after = strip((await dumpDatabase(t.DB, { orgId: B })).sql);
      if (!process.env.ISOLATION_ROUTES) expect(tried).toBeGreaterThan(50);
      expect([...leaks, ...crossed, ...(after === before ? [] : ["company B data changed"])]).toEqual([]);
    }, 900_000);
  }

  it("a live connection joins only its own company's hub and chat channels", async () => {
    for (const [who] of WHO) {
      live.orgs.length = 0;
      live.channels.length = 0;
      const res = await call(who, "GET", "/live", "{}", { origin: "http://localhost:5173", host: "localhost:8787", upgrade: "websocket" });
      // Logins without live updates (client, provider) are turned away before any hub is reached.
      expect([426, 403], who).toContain(res.status);
      expect([...new Set(live.orgs)], who).toEqual(res.status === 426 ? [A] : []);
      expect(live.channels.filter((c) => /_b_|mkb_/.test(c)), who).toEqual([]);
    }
  });
});
