import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HELP_UNKNOWN, rankHelp, type FeedbackIntakePayload, type HelpAnswer, type PeekView, type ProblemReportResult } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { answerHelp } from "./help-ask";
import { postToIntake, retryFeedbackReports, scopeReport, signIntake } from "./feedback-board";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  const seed = execFileSync("npx", ["tsx", join(__dirname, "../../scripts/seed.ts")], { encoding: "utf8" });
  for (const line of seed.split("\n").filter((l) => l.trim() && !l.startsWith("--"))) await t.DB.prepare(line).run();
  for (const [token, userId] of [["t-senior", "usr_admin"], ["t-chief", "usr_chief"]]) {
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(token!), userId, Date.now() + 86_400_000, Date.now()).run();
  }
}, 120_000);
afterAll(() => t?.dispose());

async function call<T>(token: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await app.fetch(
    new Request(`http://localhost:8787${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }),
    env,
    ctx,
  );
  return { status: res.status, json: (await res.json().catch(() => null)) as T };
}

describe("peek cards (EVE2)", () => {
  it("shows a scribe's phone, Home Division and profile link", async () => {
    const r = await call<PeekView>("t-senior", "GET", "/api/peek/scribe/scr_2");
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ name: "Taylor Kim", phone: "555-0101", division: "North", href: "/scribes/scr_2" });
    expect(r.json.facts).toContain("In training");
  });

  it("keeps a Chief Scribe to their own Divisions", async () => {
    expect((await call("t-chief", "GET", "/api/peek/scribe/scr_1")).status).toBe(200);
    expect((await call("t-chief", "GET", "/api/peek/scribe/scr_5")).status).toBe(404);
    expect((await call("t-chief", "GET", "/api/peek/provider/prv_1")).status).toBe(200);
    expect((await call("t-chief", "GET", "/api/peek/provider/prv_2")).status).toBe(404);
    expect((await call("t-chief", "GET", "/api/peek/nope/prv_1")).status).toBe(404);
  });

  it("shows a site's Divisions and address facts", async () => {
    const r = await call<PeekView>("t-senior", "GET", "/api/peek/site/site_central");
    expect(r.status).toBe(200);
    expect(r.json.division).toBe("South");
    expect(r.json.href).toBe("/sites?id=site_central");
  });
});

describe("report a problem (EVE5)", () => {
  const report = { kind: "bug", text: "The coverage list cuts off site names on my phone.", page: "/coverage?from=2026-12-01", device: "Android phone, 390×844" };

  it("keeps the report pending when the board isn't set up", async () => {
    const r = await call<ProblemReportResult>("t-senior", "POST", "/api/problem-reports", report);
    expect(r.status).toBe(201);
    expect(r.json.sent).toBe(false);
    const row = await t.DB.prepare("SELECT board_status, board_error, task_id FROM problem_reports WHERE id = ?").bind(r.json.id).first<{ board_status: string; board_error: string; task_id: string | null }>();
    expect(row).toMatchObject({ board_status: "pending", board_error: "not set up", task_id: null });
  });

  it("refuses patient information", async () => {
    const r = await call("t-senior", "POST", "/api/problem-reports", { ...report, text: "Patient John Smith DOB 01/02/1960 was on the list" });
    expect(r.status).toBe(422);
  });

  it("serves the screenshot to managers only from this org", async () => {
    const png = "data:image/png;base64,iVBORw0KGgo=";
    const r = await call<ProblemReportResult>("t-chief", "POST", "/api/problem-reports", { ...report, kind: "idea", screenshot: png });
    const res = await app.fetch(new Request(`http://localhost:8787/api/problem-reports/${r.json.id}/screenshot`, { headers: { authorization: "Bearer t-senior" } }), env, ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
  });

  it("sends pending reports signed, without name or screenshot, on the hourly retry", async () => {
    const seen: { headers: Headers; body: string }[] = [];
    const ok = (async (_url: string, init: RequestInit) => {
      seen.push({ headers: new Headers(init.headers), body: String(init.body) });
      return new Response("{}", { status: seen.length === 1 ? 201 : 200 });
    }) as unknown as typeof fetch;
    const ai = { run: async () => ({ response: { title: "Site names cut off on phones", problem: "On a phone the Coverage list cuts off site names.", change: "Site names wrap so they can be read.", notIncluded: "" } }) };
    const live = { ...env, AI: ai, FEEDBACK_INTAKE_URL: "https://hq.test/api/intake/reports", FEEDBACK_INTAKE_SECRET: "s".repeat(32) } as unknown as Bindings;
    const tally = await retryFeedbackReports(live, new Date(), ok);
    expect(tally.sent).toBe(2);
    const p = JSON.parse(seen[0]!.body) as FeedbackIntakePayload;
    expect(p).toMatchObject({ version: 1, kind: "bug", original: report.text, page: report.page, company: { id: "org_demo" } });
    expect(p.scoped?.title).toBe("Site names cut off on phones");
    expect(seen[1]!.body).not.toContain("data:image");
    for (const s of seen) expect(s.body).not.toMatch(/usr_|Ale|@/);
    const ts = Number(seen[0]!.headers.get("x-roster-timestamp"));
    expect(seen[0]!.headers.get("x-roster-signature")).toBe(await signIntake("s".repeat(32), ts, seen[0]!.body));
    const left = await t.DB.prepare("SELECT count(*) AS n FROM problem_reports WHERE board_status = 'pending'").first<{ n: number }>();
    expect(left?.n).toBe(0);
  });
});

describe("feedback board intake", () => {
  const payload: FeedbackIntakePayload = { version: 1, reportId: "prb_1", company: { id: "org_1", name: "Acme" }, kind: "idea", original: "x", scoped: null, page: "/", device: "d", sentAt: "2026-12-19T00:00:00Z" };
  const status = (n: number) => (async () => new Response("", { status: n })) as unknown as typeof fetch;
  const set = { FEEDBACK_INTAKE_URL: "https://hq.test/api/intake/reports", FEEDBACK_INTAKE_SECRET: "k" };

  it("signs with v1= and hex HMAC-SHA256 of timestamp.body", async () => {
    // HMAC-SHA256("key", "1.hello")
    const expected = await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", new TextEncoder().encode("key"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), new TextEncoder().encode("1.hello"));
    expect(await signIntake("key", 1, "hello")).toBe(`v1=${Buffer.from(expected).toString("hex")}`);
  });

  it("reads only the status: 2xx sent, 400/401/413 failed, others retried", async () => {
    expect((await postToIntake(set, payload, status(201))).outcome).toBe("sent");
    expect((await postToIntake(set, payload, status(200))).outcome).toBe("sent");
    for (const n of [400, 401, 413]) expect((await postToIntake(set, payload, status(n))).outcome).toBe("failed");
    for (const n of [429, 500, 503]) expect((await postToIntake(set, payload, status(n))).outcome).toBe("retry");
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect((await postToIntake(set, payload, down)).outcome).toBe("retry");
    expect(await postToIntake({}, payload, status(201))).toEqual({ outcome: "retry", error: "not set up" });
  });

  it("gives no scoped version when the AI is missing or answers nonsense", async () => {
    expect(await scopeReport(null, { kind: "bug", text: "x" })).toBeNull();
    expect(await scopeReport({ run: async () => ({ response: "no" }) }, { kind: "bug", text: "x" })).toBeNull();
  });
});

describe("ask the help drawer (ONB7)", () => {
  const sources = [
    { path: "/coverage", title: "Coverage", text: "See open shifts for the next two weeks. Change the range with From and To." },
    { path: "/time-off", title: "Time off", text: "Approve or deny time off requests." },
  ];

  it("picks entries that share words with the question", () => {
    expect(rankHelp("How do I change the coverage range?", sources).map((s) => s.path)).toEqual(["/coverage"]);
    expect(rankHelp("bananas", sources)).toEqual([]);
  });

  it("says I don't know without asking the AI when nothing matches", async () => {
    const ai = { run: vi.fn() };
    const a = await answerHelp(ai, { question: "What is the weather?", sources });
    expect(a).toEqual<HelpAnswer>({ answer: HELP_UNKNOWN, links: [], unknown: true });
    expect(ai.run).not.toHaveBeenCalled();
  });

  it("answers from the help and links the pages used", async () => {
    const ai = { run: async () => ({ response: { answer: "Use From and To at the top of Coverage.", used: ["/coverage"], unknown: false } }) };
    const a = await answerHelp(ai, { question: "How do I change the coverage range?", sources });
    expect(a).toEqual({ answer: "Use From and To at the top of Coverage.", links: [{ path: "/coverage", title: "Coverage" }], unknown: false });
  });

  it("falls back to links when the AI fails", async () => {
    const ai = { run: async () => Promise.reject(new Error("down")) };
    const a = await answerHelp(ai, { question: "How do I change the coverage range?", sources });
    expect(a.links[0]?.path).toBe("/coverage");
  });
});
