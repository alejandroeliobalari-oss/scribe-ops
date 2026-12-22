/**
 * Task rules (docs/adr/0037) against a real local D1 with the demo seed: each person's own rules,
 * email matching with a fake inbox (body read only when needed, once per email), event rules
 * that prime first, and who may see or change a rule.
 */
import { vi } from "vitest";
vi.mock("../live/hub", () => ({ emitLive: async () => undefined, emitChat: async () => undefined, syncLiveChannels: async () => undefined, hubFor: () => ({ fetch: async () => new Response(null, { status: 426 }) }), LiveHub: class {} }));
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TaskRuleActivity, TaskRuleInboxView, TaskRuleView } from "@scribe-ops/shared";
import { sha256Hex } from "../auth/session";
import { app } from "../index";
import type { Bindings } from "../env";
import { testD1 } from "../test/d1";
import { GmailError, type MessageHeaders } from "../assistant/gmail";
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

/**
 * A fake inbox: emails in arrival order, with Gmail-style history (the history id is how many
 * emails had arrived). `stale` makes the next history read fail with 404, like an id Gmail dropped.
 */
function fakeInbox(mail: (MessageHeaders & { body: string })[]) {
  const stats = { bodies: 0, headers: 0, listed: 0, stale: false };
  const find = (id: string) => mail.find((m) => m.id === id)!;
  const deps: EngineDeps = {
    inbox: async () => ({
      source: "own",
      email: "me@scribeamerica.com",
      reader: {
        addedSince: async (h) => {
          if (stats.stale) {
            stats.stale = false;
            throw new GmailError(404, "Requested entity was not found.");
          }
          return { ids: mail.slice(Number(h)).map((m) => m.id), historyId: String(mail.length), calls: 1 };
        },
        historyId: async () => String(mail.length),
        list: async () => {
          stats.listed++;
          return mail.map((m) => m.id).reverse();
        },
        headers: async (id) => {
          stats.headers++;
          const { body: _b, ...h } = find(id);
          return h;
        },
        body: async (id) => {
          stats.bodies++;
          return find(id).body;
        },
      },
    }),
  };
  return { deps, stats, mail };
}
const email = (id: string, from: string, subject: string, body = "", more: Partial<MessageHeaders> = {}) => ({
  id,
  fromEmail: from,
  fromName: null,
  subject,
  receivedAt: new Date(Date.now() + 60_000).toISOString(),
  body,
  ...more,
});
const outcomes = async (ruleId: string) =>
  ((await t.DB.prepare("SELECT key, outcome FROM task_rule_hits WHERE rule_id = ? ORDER BY key").bind(ruleId).all()).results as { key: string; outcome: string }[]).map((r) => `${r.key}=${r.outcome}`);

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

  it("reads only new mail through Gmail history, and falls back to a listing when the id is too old", async () => {
    const { deps, stats, mail } = fakeInbox([email("h1", "sam.rivera@example.com", "Hello")]);
    const at = new Date(Date.now() + 90_000);
    await t.DB.prepare("DELETE FROM rule_inboxes WHERE user_id = 'usr_admin'").run();
    await runTaskRules(env, "org_demo", at, deps);
    expect(stats.listed).toBe(1); // first run: no history id yet
    mail.push(email("h2", "sam.rivera@example.com", "Sick today"));
    stats.headers = 0;
    await runTaskRules(env, "org_demo", new Date(at.getTime() + 300_000), deps);
    expect(stats.listed).toBe(1);
    expect(stats.headers).toBe(1); // only h2
    expect((await tasks(emailRule)).map((x) => x.gmail_message_id)).toContain("h2");
    mail.push(email("h3", "sam.rivera@example.com", "Still sick"));
    stats.stale = true;
    await runTaskRules(env, "org_demo", new Date(at.getTime() + 600_000), deps);
    expect(stats.listed).toBe(2);
    expect((await tasks(emailRule)).map((x) => x.gmail_message_id)).toContain("h3");
  });

  it("runs rules in order: the first match adds the task, skips auto-replies, skip words, and repeat conversations", async () => {
    await t.DB.prepare("DELETE FROM task_rules WHERE owner_user_id = 'usr_admin'").run();
    await t.DB.prepare("DELETE FROM rule_inboxes WHERE user_id = 'usr_admin'").run();
    const make = async (name: string, conditions: Record<string, unknown>) =>
      (await call<{ id: string }>("POST", "/api/task-rules", { name, trigger: "email_received", conditions, task: { title: "{subject}" } })).json.id;
    const first = await make("Sick", { from: "any_scribe", subjectWords: ["sick"], skipWords: ["feeling better"] });
    const second = await make("Any scribe", { from: "any_scribe" });
    const { json } = await call<TaskRuleView[]>("GET", "/api/task-rules");
    expect(json.map((r) => [r.name, r.position])).toEqual([["Sick", 0], ["Any scribe", 1]]);
    const { deps } = fakeInbox([
      email("o1", "sam.rivera@example.com", "Sick today", "", { threadId: "t1" }),
      email("o2", "sam.rivera@example.com", "Re: Sick today", "", { threadId: "t1" }),
      email("o3", "sam.rivera@example.com", "Sick again", "", { threadId: "t2", automatic: true }),
      email("o4", "sam.rivera@example.com", "Sick note: feeling better", "", { threadId: "t3" }),
    ]);
    await runTaskRules(env, "org_demo", new Date(Date.now() + 120_000), deps);
    expect((await tasks(first)).map((x) => x.title)).toEqual(["Sick today"]);
    expect(await outcomes(first)).toEqual(["gm:o1=task", "gm:o2=same_conversation", "gm:o3=automatic", "gm:o4=no_match", "th:t1=same_conversation"]);
    // The second rule only gets what the first passed on; o2 was the first rule's conversation.
    expect(await outcomes(second)).toEqual(["gm:o1=earlier_rule", "gm:o2=earlier_rule", "gm:o3=automatic", "gm:o4=task", "th:t3=same_conversation"]);

    const act = await call<TaskRuleActivity[]>("GET", `/api/task-rules/${first}/activity`);
    expect(act.json.map((a) => a.outcome).sort()).toEqual(["automatic", "same_conversation", "task"]);
    expect(act.json.find((a) => a.outcome === "task")).toMatchObject({ taskTitle: "Sick today", taskStatus: "open" });
    expect((await call(`GET`, `/api/task-rules/${first}/activity`, undefined, CHIEF)).status).toBe(404);

    expect((await call("POST", "/api/task-rules/reorder", { ids: [first] })).status).toBe(400);
    expect((await call("POST", "/api/task-rules/reorder", { ids: [second, first] })).status).toBe(200);
    expect((await call<TaskRuleView[]>("GET", "/api/task-rules")).json.map((r) => r.name)).toEqual(["Any scribe", "Sick"]);
  });

  it("stops at the hourly cap and tells the owner once", async () => {
    const id = (await call<{ id: string }>("POST", "/api/task-rules", { name: "Flood", trigger: "email_received", conditions: { from: "anyone", subjectWords: ["flood"] }, task: { title: "{subject}" } })).json.id;
    await t.DB.prepare("DELETE FROM rule_inboxes WHERE user_id = 'usr_admin'").run();
    const now = new Date(Date.now() + 120_000);
    for (let i = 0; i < 20; i++)
      await t.DB.prepare("INSERT INTO task_rule_hits (rule_id, key, acted, outcome, created_at) VALUES (?, ?, 1, 'task', ?)").bind(id, `gm:old${i}`, new Date(now.getTime() - 60_000).toISOString()).run();
    const { deps } = fakeInbox([email("f1", "x@example.com", "flood 1"), email("f2", "y@example.com", "flood 2")]);
    await runTaskRules(env, "org_demo", now, deps);
    expect(await tasks(id)).toEqual([]);
    expect((await outcomes(id)).filter((o) => o.startsWith("gm:f"))).toEqual(["gm:f1=capped", "gm:f2=capped"]);
    const n = await t.DB.prepare("SELECT count(*) AS n FROM notifications WHERE kind = 'task_rule' AND title LIKE '%Flood%'").first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("lets a senior role give a rule's tasks to a chief, and nobody else", async () => {
    const bad = await call("POST", "/api/task-rules", { name: "x", trigger: "call_out", task: { title: "x", assignTo: "usr_admin" } }, CHIEF);
    expect(bad.status).toBe(400);
    const id = (await call<{ id: string }>("POST", "/api/task-rules", { name: "Chief's", trigger: "email_received", conditions: { from: "anyone", subjectWords: ["for chief"] }, task: { title: "{subject}", assignTo: "usr_chief" } })).json.id;
    const view = (await call<TaskRuleView[]>("GET", "/api/task-rules")).json.find((r) => r.id === id)!;
    expect(view.assignToName).toBe("Demo Chief Scribe");
    expect(view.sentence).toContain("for Demo Chief Scribe");
    await t.DB.prepare("DELETE FROM rule_inboxes WHERE user_id = 'usr_admin'").run();
    await runTaskRules(env, "org_demo", new Date(Date.now() + 120_000), fakeInbox([email("c1", "x@example.com", "Note for chief")]).deps);
    const row = await t.DB.prepare("SELECT assigned_to, assigned_by FROM tasks WHERE rule_id = ?").bind(id).first();
    expect(row).toEqual({ assigned_to: "usr_chief", assigned_by: "usr_admin" });
  });

  it("turns on AI watching the inbox with one switch, after the person's own rules", async () => {
    await t.DB.prepare("DELETE FROM task_rules WHERE owner_user_id = 'usr_admin'").run();
    await t.DB.prepare("DELETE FROM rule_inboxes WHERE user_id = 'usr_admin'").run();
    const mine = (await call<{ id: string }>("POST", "/api/task-rules", { name: "Sick", trigger: "email_received", conditions: { from: "any_scribe", subjectWords: ["sick"] }, task: { title: "{subject}" } })).json.id;
    expect((await call<{ enabled: boolean }>("GET", "/api/task-rules/ai-watch")).json.enabled).toBe(false);
    const on = await call<{ enabled: boolean; ruleId: string }>("PUT", "/api/task-rules/ai-watch", { email: true });
    expect(on.json.enabled).toBe(true);
    const again = await call<{ ruleId: string }>("PUT", "/api/task-rules/ai-watch", { email: true });
    expect(again.json.ruleId).toBe(on.json.ruleId); // one per person
    const rules = (await call<TaskRuleView[]>("GET", "/api/task-rules")).json;
    expect(rules.map((r) => [r.name, r.kind])).toEqual([["Sick", "rule"], ["AI watches my inbox", "ai_watch"]]);
    expect(rules[1]!.sentence).toContain("AI reads email from scribes, providers and leadership");
    expect((await call<{ leaders: string[] }>("PUT", "/api/task-rules/ai-watch", { email: true, leaders: ["@corp.example"] })).json.leaders).toEqual(["@corp.example"]);
    const prompts: string[] = [];
    const ai = {
      run: async (_m: string, input: Record<string, unknown>) => {
        const [sys, user] = (input.messages as { content: string }[]).map((m) => m.content);
        prompts.push(`${sys}\n${user}`);
        if (user!.includes("All hands")) return { response: { fits: true, title: "Read the all-hands note", details: "", due_in_days: 2, fyi: true } };
        if (user!.includes("Budget")) return { response: { fits: true, title: "Send the budget numbers", details: "", due_in_days: 1, fyi: false } };
        return { response: { fits: true, title: "Answer Sam about Friday", details: "", due_in_days: 1, fyi: false } };
      },
    };
    const { deps } = fakeInbox([
      email("w1", "sam.rivera@example.com", "Sick today"),
      email("w2", "sam.rivera@example.com", "Quick question about Friday"),
      email("w3", "stranger@example.com", "Sale!"),
      email("w4", "chief@scribeamerica.com", "Budget", "Can you send the numbers?"),
      email("w5", "ceo@corp.example", "All hands", "Notes from today", { automatic: true }),
    ]);
    await runTaskRules(env, "org_demo", new Date(Date.now() + 120_000), { ...deps, ai });
    expect((await tasks(mine)).map((x) => x.title)).toEqual(["Sick today"]);
    expect((await tasks(on.json.ruleId)).map((x) => [x.title, x.due_date === null])).toEqual([
      ["Answer Sam about Friday", false],
      ["Send the budget numbers", false],
      ["FYI: Read the all-hands note", true],
    ]);
    expect(await outcomes(on.json.ruleId)).toEqual(["gm:w1=earlier_rule", "gm:w2=task", "gm:w3=no_match", "gm:w4=task", "gm:w5=task"]);
    // A Roster manager and a listed domain are leadership; AI is told to make a task for them.
    expect(prompts.filter((p) => p.includes("(leadership)") && p.includes("so fits is true"))).toHaveLength(2);
    await call("PUT", "/api/task-rules/ai-watch", { enabled: false });
    expect((await call<{ enabled: boolean }>("GET", "/api/task-rules/ai-watch")).json.enabled).toBe(false);
  });

  it("lets AI decide: reads only emails that pass the other checks, writes the task, and stops at the daily limit", async () => {
    await t.DB.prepare("DELETE FROM task_rules WHERE owner_user_id = 'usr_admin'").run();
    await t.DB.prepare("DELETE FROM rule_inboxes WHERE user_id = 'usr_admin'").run();
    const res = await call<{ id: string }>("POST", "/api/task-rules", {
      name: "Can't make it",
      trigger: "email_received",
      conditions: { from: "any_scribe", aiAsk: "a scribe says they can't make a shift" },
      task: { title: "Email from {sender}", dueInDays: 3 },
    });
    expect(res.status).toBe(201);
    const id = res.json.id;
    const { json } = await call<TaskRuleView[]>("GET", "/api/task-rules");
    expect(json[0]!.sentence).toBe("When an email from a scribe arrives and AI says it's about “a scribe says they can't make a shift”, have AI write a task due in 3 days.");
    const prompts: string[] = [];
    const ai = {
      run: async (_m: string, input: Record<string, unknown>) => {
        const user = (input.messages as { content: string }[])[1]!.content;
        prompts.push(user);
        return user.includes("won't make it")
          ? { response: { fits: true, title: "Find cover for Sam's Friday shift", details: "Sam can't come in Friday.", due_in_days: 0 } }
          : { response: { fits: false, title: "", details: "", due_in_days: null } };
      },
    };
    const inbox = fakeInbox([
      email("a1", "sam.rivera@example.com", "Friday", "Sorry, I won't make it Friday. MRN 12345678"),
      email("a2", "sam.rivera@example.com", "Thanks", "Thanks for the schedule!"),
      email("a3", "stranger@example.com", "Friday", "I won't make it"),
    ]);
    await runTaskRules(env, "org_demo", new Date(Date.now() + 120_000), { ...inbox.deps, ai });
    expect(prompts).toHaveLength(2); // the stranger isn't a scribe, so AI never reads it
    expect(prompts[0]).not.toContain("12345678");
    const row = await t.DB.prepare("SELECT title, details, due_date FROM tasks WHERE rule_id = ?").bind(id).first<{ title: string; details: string; due_date: string }>();
    expect(row).toMatchObject({ title: "Find cover for Sam's Friday shift", details: "Sam can't come in Friday." });
    expect(await outcomes(id)).toEqual(["gm:a1=task", "gm:a2=ai_no", "gm:a3=no_match"]);

    // Past the day's limit, AI isn't asked and the owner is told once.
    // The limit counts reads since UTC midnight, so the reads are stamped with the run's own time:
    // near midnight, Date.now() + 400 s is already tomorrow.
    const later = new Date(Date.now() + 400_000);
    for (let i = 0; i < 100; i++) await t.DB.prepare("INSERT INTO task_rule_hits (rule_id, key, acted, outcome, used_ai, created_at) VALUES (?, ?, 0, 'ai_no', 1, ?)").bind(id, `gm:x${i}`, later.toISOString()).run();
    inbox.mail.push(email("a4", "sam.rivera@example.com", "Monday", "I won't make it Monday"));
    prompts.length = 0;
    await runTaskRules(env, "org_demo", later, { ...inbox.deps, ai });
    expect(prompts).toHaveLength(0);
    expect((await outcomes(id)).filter((o) => o.startsWith("gm:a4"))).toEqual(["gm:a4=ai_limit"]);
    const n = await t.DB.prepare("SELECT count(*) AS n FROM notifications WHERE title LIKE 'AI has read%'").first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("reads direct messages to a manager and @mentions of them, never scribes' own chats, and makes AI tasks to keep or dismiss", async () => {
    await t.DB.prepare("DELETE FROM task_rules WHERE owner_user_id = 'usr_admin'").run();
    const at = (s: number) => new Date(Date.now() + s * 1000).toISOString();
    await exec(`INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_sam', 'org_demo', 'sam.u@example.com', 'Sam Rivera', 'scribe')
UPDATE scribes SET user_id = 'usr_sam' WHERE id = 'scr_1'
INSERT INTO users (id, org_id, email, name, role) VALUES ('usr_tay', 'org_demo', 'tay.u@example.com', 'Taylor Kim', 'scribe')
INSERT INTO chat_channels (id, org_id, kind, name) VALUES ('chc_dm', 'org_demo', 'direct', 'dm')
INSERT INTO chat_members (channel_id, user_id) VALUES ('chc_dm', 'usr_sam')
INSERT INTO chat_members (channel_id, user_id) VALUES ('chc_dm', 'usr_admin')
INSERT INTO chat_channels (id, org_id, kind, name) VALUES ('chc_dm2', 'org_demo', 'direct', 'dm2')
INSERT INTO chat_members (channel_id, user_id) VALUES ('chc_dm2', 'usr_sam')
INSERT INTO chat_members (channel_id, user_id) VALUES ('chc_dm2', 'usr_tay')
INSERT INTO chat_channels (id, org_id, kind, name) VALUES ('chc_div', 'org_demo', 'division', 'North')`);
    const post = (id: string, channel: string, author: string, name: string, body: string, when: string) =>
      t.DB.prepare("INSERT INTO chat_messages (id, org_id, channel_id, author_user_id, author_name, author_role, body, created_at) VALUES (?, 'org_demo', ?, ?, ?, 'scribe', ?, ?)").bind(id, channel, author, name, body, when).run();
    const on = await call<{ chat: boolean; email: boolean; chatRuleId: string }>("PUT", "/api/task-rules/ai-watch", { chat: true });
    expect(on.json).toMatchObject({ chat: true, email: false });
    const ruleId = on.json.chatRuleId;
    await post("chm_1", "chc_dm", "usr_sam", "Sam Rivera", "Hey, can you approve my swap for Friday?", at(60));
    await post("chm_2", "chc_dm", "usr_sam", "Sam Rivera", "It's with Taylor at North Clinic", at(70));
    await post("chm_3", "chc_dm", "usr_sam", "Sam Rivera", "thanks!", at(4000));
    await post("chm_4", "chc_dm2", "usr_sam", "Sam Rivera", "Can you cover me Friday?", at(80));
    await post("chm_5", "chc_div", "usr_tay", "Taylor Kim", "@Demo Senior Chief the badge reader at North is broken", at(90));
    await post("chm_6", "chc_div", "usr_tay", "Taylor Kim", "Anyone want lunch?", at(95));
    await exec(`INSERT INTO mentions (id, org_id, user_id, by_user_id, by_name, "where", entity_id, source_id, excerpt, link) VALUES ('men_1', 'org_demo', 'usr_admin', 'usr_tay', 'Taylor Kim', 'chat', 'chc_div', 'chm_5', 'x', '/chat/chc_div')`);
    const seen: string[] = [];
    const ai = {
      run: async (_m: string, input: Record<string, unknown>) => {
        const user = (input.messages as { content: string }[])[1]!.content;
        seen.push(user);
        return user.includes("badge")
          ? { response: { fits: true, title: "Get the North badge reader fixed", details: "", due_in_days: 1, fyi: false } }
          : { response: { fits: true, title: "Approve Sam's Friday swap", details: "With Taylor at North Clinic.", due_in_days: 0, fyi: false } };
      },
    };
    await runTaskRules(env, "org_demo", new Date(Date.now() + 5000_000), { ...fakeInbox([]).deps, ai });
    // Sam's two messages in a row are one read; "thanks!" is dropped; scribe-to-scribe and plain channel chatter are never read.
    expect(seen).toHaveLength(2);
    expect(seen.join("\n")).toContain("approve my swap for Friday?\nIt's with Taylor");
    expect(seen.join("\n")).not.toContain("cover me");
    expect(seen.join("\n")).not.toContain("lunch");
    const made = (await t.DB.prepare("SELECT id, title, source, scribe_id, chat_message_id, ai_review FROM tasks WHERE rule_id = ? ORDER BY title").bind(ruleId).all()).results as Record<string, unknown>[];
    expect(made).toEqual([
      { id: expect.any(String), title: "Approve Sam's Friday swap", source: "chat", scribe_id: "scr_1", chat_message_id: "chm_2", ai_review: 1 },
      { id: expect.any(String), title: "Get the North badge reader fixed", source: "chat", scribe_id: null, chat_message_id: "chm_5", ai_review: 1 },
    ]);
    // Nothing twice on the next run.
    seen.length = 0;
    await runTaskRules(env, "org_demo", new Date(Date.now() + 5100_000), { ...fakeInbox([]).deps, ai });
    expect(seen).toHaveLength(0);

    // The Tasks page links back to the chat; Keep clears the AI tag, Dismiss closes the task.
    const list = (await call<{ id: string; chatChannelId: string | null; aiReview: boolean }[]>("GET", "/api/tasks")).json;
    const swap = list.find((x) => x.id === made[0]!.id)!;
    expect(swap).toMatchObject({ chatChannelId: "chc_dm", aiReview: true });
    expect((await call("PATCH", `/api/tasks/${swap.id}`, { aiReview: false })).status).toBe(200);
    expect((await call("PATCH", `/api/tasks/${made[1]!.id}`, { status: "dismissed" })).status).toBe(200);
    const after = (await t.DB.prepare("SELECT ai_review, status FROM tasks WHERE rule_id = ? ORDER BY title").bind(ruleId).all()).results;
    expect(after).toEqual([{ ai_review: 0, status: "open" }, { ai_review: 0, status: "dismissed" }]);
  });

  it("deletes a rule", async () => {
    const id = (await call<TaskRuleView[]>("GET", "/api/task-rules")).json[0]!.id;
    expect((await call("DELETE", `/api/task-rules/${id}`)).status).toBe(204);
    expect((await call<TaskRuleView[]>("GET", "/api/task-rules")).json.some((r) => r.id === id)).toBe(false);
  });
});
