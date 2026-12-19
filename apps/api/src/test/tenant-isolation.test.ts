/**
 * Tenant isolation (SAA7, docs/adr/0016): no org can ever read or change another org's data.
 * Two orgs get the same demo data under different ids. Then, signed in as each kind of user in
 * org A, every API route is called, with org B's ids wherever a route takes an id. No answer
 * may contain an org B id, and org B's data must be byte-for-byte unchanged afterwards.
 * New routes are covered automatically.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex } from "../auth/session";
import { dumpDatabase } from "../ops/backup";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "./d1";

const PREFIXES = ["org", "div", "pat", "prv", "scr", "shf", "site", "usr", "tsk", "act", "ntf", "tor", "tcc", "doc", "eml", "tpl", "err"];
const toB = (sql: string) =>
  sql
    .replace(new RegExp(`'(${PREFIXES.join("|")})_([A-Za-z0-9_]+)'`, "g"), "'$1_b_$2'")
    .replace(/@scribeamerica\.com/g, "@other-team.test")
    .replace(/@example\.com/g, "@other-team.example")
    .replace(/Demo scribe team/g, "Other Team B");

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const tokens: Record<string, string> = {};
let bIds: string[] = [];

async function exec(sql: string) {
  for (const line of sql.split("\n").filter((l) => l.trim() && !l.startsWith("--"))) await t.DB.prepare(line).run();
}

/** Extra rows the seed doesn't make, so per-org tables beyond the directory are covered too. */
function extras(): string {
  return [
    `INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_scribe1', 'org_demo', 'sam.rivera@scribeamerica.com', 'Sam Rivera', 'scribe');`,
    `UPDATE scribes SET user_id = 'usr_scribe1' WHERE id = 'scr_1';`,
    `INSERT INTO tasks (id, org_id, title, status, source) VALUES ('tsk_1', 'org_demo', 'Call Dr. Lin', 'open', 'manual');`,
    `INSERT INTO activity_log (id, org_id, actor_type, actor_name, action, entity_type, summary) VALUES ('act_1', 'org_demo', 'system', 'Roster', 'x', 'other', 'Something happened');`,
    `INSERT INTO notifications (id, org_id, user_id, kind, title) VALUES ('ntf_1', 'org_demo', 'usr_admin', 'shift_added', 'Hello');`,
    `INSERT INTO time_off_requests (id, org_id, scribe_id, start_date, end_date, notice, status) VALUES ('tor_1', 'org_demo', 'scr_1', '2027-03-01', '2027-03-03', 'advance', 'approved');`,
    `INSERT INTO time_card_corrections (id, org_id, scribe_id, site_timezone, work_date, scheduled_start, scheduled_end, clock_in, clock_out, reason, period_start, period_end) VALUES ('tcc_1', 'org_demo', 'scr_1', 'America/New_York', '2026-12-10', '08:00', '16:00', '08:00', '17:15', 'stayed_late', '2026-12-06', '2026-12-19');`,
    `INSERT INTO feature_flags (org_id, flag, division_id, enabled) VALUES ('org_demo', 'session_controls', 'div_north', 0);`,
    `INSERT INTO ops_errors (id, org_id, "where", message, signature, last_at) VALUES ('err_1', 'org_demo', 'api GET /x', 'boom', 'sig_' || 'org_demo', '2026-12-17T00:00:00Z');`,
  ].join("\n");
}

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const seed = execFileSync("npx", ["tsx", join(__dirname, "../../scripts/seed.ts")], { encoding: "utf8" }) + "\n" + extras();
  await exec(seed);
  await exec(toB(seed));
  for (const [who, userId] of [["senior", "usr_admin"], ["chief", "usr_chief"], ["scribe", "usr_scribe1"]] as const) {
    const token = `test-token-${who}`;
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(token), userId, Date.now() + 86_400_000, Date.now()).run();
    tokens[who] = token;
  }
  const dump = await dumpDatabase(t.DB, { orgId: "org_b_demo" });
  bIds = [...new Set(dump.sql.match(new RegExp(`\\b(?:${PREFIXES.join("|")})_b_[A-Za-z0-9_]+`, "g")) ?? [])];
}, 120_000);
afterAll(() => t?.dispose());

const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

async function call(who: string, method: string, path: string): Promise<{ status: number; body: string }> {
  const init: RequestInit = { method, headers: { authorization: `Bearer ${tokens[who]}`, "content-type": "application/json" } };
  if (method !== "GET" && method !== "DELETE") init.body = "{}";
  const res = await app.fetch(new Request(`http://localhost:8787${path}`, init), env, ctx);
  return { status: res.status, body: await res.text() };
}

/** Org B ids to try for a route's params: ids of the kind its path is about, else every kind. */
function candidates(path: string): string[] {
  const kinds: [RegExp, string][] = [[/shift|open-shift|portal/, "shf"], [/provider|document/, "prv"], [/scribe/, "scr"], [/site/, "site"], [/pattern/, "pat"], [/task/, "tsk"], [/division/, "div"], [/member|user/, "usr"], [/time-off/, "tor"], [/notification/, "ntf"]];
  const hits = kinds.filter(([re]) => re.test(path)).map(([, k]) => k);
  const pool = hits.length ? bIds.filter((id) => hits.some((k) => id.startsWith(`${k}_b_`))) : bIds;
  return pool.length ? pool.slice(0, 6) : bIds.slice(0, 6);
}

function routeList() {
  const seen = new Set<string>();
  return app.routes
    .filter((r) => r.method !== "ALL" && r.path.startsWith("/api/") && !r.path.includes("*") && !r.path.includes("/public/"))
    .filter((r) => (seen.has(`${r.method} ${r.path}`) ? false : (seen.add(`${r.method} ${r.path}`), true)));
}

describe("tenant isolation", () => {
  it("has org B data to protect", () => {
    expect(bIds.length).toBeGreaterThan(20);
    expect(routeList().length).toBeGreaterThan(40);
  });

  for (const who of ["senior", "chief", "scribe"] as const) {
    it(`a ${who} in org A never sees or changes org B`, async () => {
      const before = (await dumpDatabase(t.DB, { orgId: "org_b_demo" })).sql.replace(/^-- Roster backup .*$/m, "");
      const leaks: string[] = [];
      const statuses: Record<number, number> = {};
      // Ids this user typed into a URL may come back (e.g. in their own Activity Log); only others count as leaks.
      const supplied = new Set<string>();
      for (const r of routeList()) {
        const paths = r.path.includes(":")
          ? candidates(r.path).map((id) => r.path.replace(/:[A-Za-z]+/g, id))
          : [r.path];
        for (const p of paths) {
          for (const id of bIds) if (p.includes(id)) supplied.add(id);
          const { status, body } = await call(who, r.method, p);
          statuses[status] = (statuses[status] ?? 0) + 1;
          const leaked = bIds.find((id) => body.includes(id) && !p.includes(id) && !supplied.has(id));
          if (leaked) leaks.push(`${r.method} ${r.path} (${status}) returned ${leaked}`);
          if (r.path.includes(":") && status >= 200 && status < 300 && r.method === "GET" && /"(name|title|email)"/.test(body) && body.includes("_b_")) {
            leaks.push(`${r.method} ${p} answered ${status} with org B data`);
          }
        }
      }
      const after = (await dumpDatabase(t.DB, { orgId: "org_b_demo" })).sql.replace(/^-- Roster backup .*$/m, "");
      // Sanity: the user really was signed in and reached real handlers.
      expect(statuses[200] ?? 0).toBeGreaterThan(5);
      expect(leaks).toEqual([]);
      expect(after === before, "org B data changed").toBe(true);
    }, 120_000);
  }
});
