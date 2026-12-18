/**
 * Task rules (docs/adr/0037) against a real local D1 with the demo seed: each person's own rules,
 * email matching with a fake inbox (body read only when needed, once per email), event rules
 * that prime first, and who may see or change a rule.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TaskRuleInboxView, TaskRuleView } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import type { MessageHeaders } from "../assistant/gmail";
import { runTaskRules, type EngineDeps } from "./engine";
import { askForGmailOnSignIn } from "./inbox";

let t: Awaited<ReturnType<typeof testD1>>;
let env: Bindings;
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined, props: {} } as unknown as ExecutionContext;
const SENIOR = "test-token-senior";
const CHIEF = "test-token-chief";

async function exec(sql: string) {
  for (const line of sql.split("\n").filter((l) => l.trim() && !l.startsWith("--"))) await t.DB.prepare(line).run();
}
async function call<T = unknown>(method: string, path: string, body?: unknown, token = SENIOR): Promise<{ status: number; json: T }> {
  const init: RequestInit = { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await app.fetch(new Request(`http://localhost:8787${path}`, init), env, ctx);
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as T };
}
const tasks = async (ruleId: string) =>
  (await t.DB.prepare("SELECT title, source, created_by, scribe_id, gmail_message_id, due_date FROM tasks WHERE rule_id = ?").bind(ruleId).all()).results as Record<string, unknown>[];

/** A fake inbox: a list of emails, counting how often bodies are read. */
function fakeInbox(mail: (MessageHeaders & { body: string })[]) {
  const stats = { bodies: 0, headers: 0 };
  const deps: EngineDeps = {
    inbox: async () => ({
      source: "own",
      email: "me@scribeamerica.com",
      reader: {
        list: async () => mail.map((m) => m.id).reverse(),
        headers: async (id) => {
          stats.headers++;
          const { body: _b, ...h } = mail.find((m) => m.id === id)!;
          return h;
        },
        body: async (id) => {
          stats.bodies++;
          return mail.find((m) => m.id === id)!.body;
        },
      },
    }),
  };
  return { deps, stats };
}

beforeAll(async () => {
  t = await testD1();
  env = { DB: t.DB, APP_URL: "http://localhost:5173", API_URL: "http://localhost:8787", DEV_LOGIN: "0", FIRST_ADMIN_EMAIL: "", GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "x", ALLOWED_EMAIL_DOMAIN: "" } as unknown as Bindings;
  await exec(execFileSync("npx", ["tsx", join(__dirname, "../../scripts/seed.ts")], { encoding: "utf8" }));
  for (const [tok, user] of [[SENIOR, "usr_admin"], [CHIEF, "usr_chief"]] as const)
    await t.DB.prepare("INSERT INTO sessions (id, user_id, expires_at, last_seen_at) VALUES (?, ?, ?, ?)").bind(await sha256Hex(tok), user, Date.now() + 86_400_000, Date.now()).run();
}, 120_000);
afterAll(() => t?.dispose());

describe("task rules", () => {
  let emailRule = "";
  let bodyRule = "";

  it("saves a person's own rule and reads it back as a sentence", async () => {
    const res = await call<{ id: string }>("POST", "/api/task-rules", {
      name: "Sam out sick",
      trigger: "email_received",
      conditions: { from: "scribes", scribeIds: ["scr_1"], subjectWords: ["sick"] },
      task: { title: "Email from {sender}: {subject}", dueInDays: 0, notify: true },
    });
    expect(res.status).toBe(201);
    emailRule = res.json.id;
    const { json } = await call<TaskRuleView[]>("GET", "/api/task-rules");
    expect(json.map((r) => r.sentence)).toEqual(["When an email from Sam Rivera arrives with “sick” in the subject, add a task due the same day and notify me."]);
  });

  it("keeps rules private to their owner", async () => {
    expect((await call<TaskRuleView[]>("GET", "/api/task-rules", undefined, CHIEF)).json).toEqual([]);
    expect((await call("PATCH", `/api/task-rules/${emailRule}`, { enabled: false }, CHIEF)).status).toBe(404);
    expect((await call("DELETE", `/api/task-rules/${emailRule}`, undefined, CHIEF)).status).toBe(404);
  });

  it("refuses providers outside a chief's divisions and rules that would catch every email", async () => {
    const r = await call("POST", "/api/task-rules", { name: "x", trigger: "call_out", conditions: { providerIds: ["prv_2"] }, task: { title: "x" } }, CHIEF);
    expect(r.status).toBe(400);
    const all = await call("POST", "/api/task-rules", { name: "x", trigger: "email_received", task: { title: "x" } });
    expect(all.status).toBe(400);
  });

  it("says when no inbox is connected", async () => {
    const { json } = await call<TaskRuleInboxView>("GET", "/api/task-rules/inbox", undefined, CHIEF);
    expect(json.source).toBeNull();
  });

  it("adds one task per matching email, and never twice", async () => {
    bodyRule = (
      await call<{ id: string }>("POST", "/api/task-rules", {
        name: "Providers mention closures",
        trigger: "email_received",
        conditions: { from: "any_provider", bodyWords: ["clinic closed"] },
        task: { title: "Check closure: {sender}" },
      })
    ).json.id;
    const at = new Date(Date.now() + 60_000);
    const h = (id: string, from: string, subject: string, body = "") => ({ id, fromEmail: from, fromName: null, subject, receivedAt: at.toISOString(), body });
    const { deps, stats } = fakeInbox([
      h("m1", "sam.rivera@example.com", "Out sick today"),
      h("m2", "stranger@example.com", "I'm sick"),
      h("m3", "sam.rivera@example.com", "Lunch?"),
      h("m4", "prv_1@example.com", "Friday", "Heads up: clinic closed on Friday."),
      h("m5", "prv_2@example.com", "Hello", "See you Monday."),
    ]);
    expect(await runTaskRules(env, "org_demo", at, deps)).toBe(2);
    expect(await tasks(emailRule)).toEqual([
      { title: "Email from Sam Rivera: Out sick today", source: "rule", created_by: "usr_admin", scribe_id: "scr_1", gmail_message_id: "m1", due_date: expect.any(String) },
    ]);
    expect((await tasks(bodyRule)).map((x) => x.title)).toEqual(["Check closure: Dr. Avery Lin"]);
    // Bodies only for provider emails, which the body rule needs.
    expect(stats.bodies).toBe(2);
    const n = await t.DB.prepare("SELECT count(*) AS n FROM notifications WHERE kind = 'task_rule' AND user_id = 'usr_admin'").first<{ n: number }>();
    expect(n?.n).toBe(1);

    stats.headers = 0;
    expect(await runTaskRules(env, "org_demo", new Date(at.getTime() + 60_000), deps)).toBe(0);
    expect(stats.headers).toBe(0);
    const { json } = await call<TaskRuleView[]>("GET", "/api/task-rules");
    expect(json.find((r) => r.id === emailRule)?.fired).toBe(1);
  });

  it("primes an event rule first, then acts on new events", async () => {
    const id = (await call<{ id: string }>("POST", "/api/task-rules", { name: "Probation", trigger: "scribe_on_probation", task: { title: "Plan for {scribe}" } })).json.id;
    await t.DB.prepare("UPDATE scribes SET on_probation = 1 WHERE id = 'scr_1'").run();
    const none = fakeInbox([]).deps;
    await runTaskRules(env, "org_demo", new Date(Date.now() + 120_000), none);
    expect(await tasks(id)).toEqual([]);
    await t.DB.prepare("UPDATE scribes SET on_probation = 1 WHERE id = 'scr_2'").run();
    await runTaskRules(env, "org_demo", new Date(Date.now() + 180_000), none);
    expect((await tasks(id)).map((x) => x.title)).toEqual(["Plan for Taylor Kim"]);
  });

  it("asks a manager to connect Gmail on their first sign-in only", async () => {
    expect(await askForGmailOnSignIn(env, "org_demo", "usr_chief", "chief_scribe")).toBe(true);
    expect(await askForGmailOnSignIn(env, "org_demo", "usr_chief", "chief_scribe")).toBe(false);
    expect(await askForGmailOnSignIn(env, "org_demo", "usr_x", "scribe")).toBe(false);
  });

  it("deletes a rule", async () => {
    expect((await call("DELETE", `/api/task-rules/${bodyRule}`)).status).toBe(204);
    expect((await call<TaskRuleView[]>("GET", "/api/task-rules")).json.some((r) => r.id === bodyRule)).toBe(false);
  });
});
