import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HELP_UNKNOWN, problemIssue, rankHelp, type HelpAnswer, type PeekView, type ProblemReportResult } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { answerHelp } from "./help-ask";
import { fileIssue, INBOX_LABELS } from "./github";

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

  it("makes a Task when GitHub isn't set up", async () => {
    const r = await call<ProblemReportResult>("t-senior", "POST", "/api/problem-reports", report);
    expect(r.status).toBe(201);
    expect(r.json.filedAs).toBe("task");
    const task = await t.DB.prepare("SELECT title, details FROM tasks WHERE id = ?").bind(r.json.taskId).first<{ title: string; details: string }>();
    expect(task?.title).toBe("Problem: The coverage list cuts off site names on my phone.");
    expect(task?.details).toContain("Page: /coverage?from=2026-12-01");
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
});

describe("GitHub issue", () => {
  it("is shaped like the Change request form and keeps the screenshot in Roster", () => {
    const i = problemIssue({ kind: "idea", text: "Let me pin clients", page: "/clients", device: "Desktop", reporter: "Ale", screenshotUrl: "https://x/api/problem-reports/prb_1/screenshot", reportId: "prb_1" });
    expect(i.title).toBe("[Change] Let me pin clients");
    expect(i.body).toContain("### What do you want instead?\nLet me pin clients");
    expect(i.body).toContain("managers sign in to see it");
    expect(i.body).not.toContain("data:image");
  });

  it("posts with the inbox labels, and gives up quietly on errors", async () => {
    let sent: { url: string; body: { labels: string[] } } | null = null;
    const ok = (async (url: string, init: RequestInit) => {
      sent = { url, body: JSON.parse(String(init.body)) };
      return new Response(JSON.stringify({ number: 99, html_url: "https://github.com/o/r/issues/99" }), { status: 201 });
    }) as unknown as typeof fetch;
    expect(await fileIssue({ GITHUB_INBOX_TOKEN: "x" }, { title: "t", body: "b" }, ok)).toEqual({ number: 99, url: "https://github.com/o/r/issues/99" });
    expect(sent!.url).toBe("https://api.github.com/repos/alejandroeliobalari-oss/scribe-ops/issues");
    expect(sent!.body.labels).toEqual(INBOX_LABELS);
    const bad = (async () => new Response("no", { status: 401 })) as unknown as typeof fetch;
    expect(await fileIssue({ GITHUB_INBOX_TOKEN: "x" }, { title: "t", body: "b" }, bad)).toBeNull();
    expect(await fileIssue({}, { title: "t", body: "b" }, ok)).toBeNull();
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
