/**
 * Task rules (docs/adr/0037): each manager's own "when this happens, add a task" rules, the inbox
 * their email rules read, and a tester that shows what a rule would have caught, without acting.
 * Every rule belongs to the person who made it: nobody else sees or changes it.
 */
import { Hono } from "hono";
import { oauthState } from "../company/address";
import { getCookie, setCookie } from "hono/cookie";
import { generateCodeVerifier, generateState } from "arctic";
import { and, desc, eq, inArray, isNull, max, ne, sql } from "drizzle-orm";
import {
  allowed, TaskRuleInput,
  eventMatches,
  isChatTrigger,
  isMessageTrigger,
  taskRuleSentence,
  type RuleTrigger,
  seesAllDivisions,
  aiWatchRule,
  aiWatchChatRule,
  AI_WATCH_ASK,
  AI_WATCH_CHAT_ASK,
  TASK_RULE_AI_PER_DAY,
  type TaskRuleActivity,
  type TaskRuleInboxView,
  type TaskRuleOutcome,
  type TaskRuleTestResult,
  type TaskRuleView,
} from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";

import { providerFilter, providerScope } from "../auth/scope";
import { db, newId, nowIso, schema } from "../db/client";
import type { AppEnv, SessionUser } from "../env";
import { emitLive } from "../live/hub";
import { setActivity } from "../activity/middleware";
import { googleClient } from "../google/token";
import { findMatches } from "../automation/rules";
import { visibleScribeIds } from "../clients/wall";
import { batches as chatBatches, isTrivial, messagesFor as chatMessagesFor, senders as chatSenders } from "../task-rules/chat";
import { activeAssignee, aiEmail, matchMessage, emailTaskTitle, matchEmail, senderDirectory, type AskAi, type LoadedRule } from "../task-rules/engine";
import { askAi } from "../task-rules/ai";

const TEST_AI_READS = 5;
import { disconnectOwnInbox, openRuleInbox, ruleInboxFor, RULE_INBOX_SCOPES } from "../task-rules/inbox";
import { fillTaskTitle } from "@scribe-ops/shared";

const t = schema.taskRules;
export const MAX_RULES_PER_PERSON = 25;
/** Cookies the shared Google callback (routes/email.ts) reads to tell a Task rules connect apart. */
export const INBOX_PURPOSE_COOKIE = "so_gconnect_purpose";

async function names(c: { env: AppEnv["Bindings"] }, orgId: string, ids: string[]): Promise<Map<string, string>> {
  const d = db(c.env.DB);
  const out = new Map<string, string>();
  const uniq = [...new Set(ids)].slice(0, 400);
  if (!uniq.length) return out;
  for (const [table, col] of [
    [schema.scribes, schema.scribes.id],
    [schema.providers, schema.providers.id],
    [schema.sites, schema.sites.id],
  ] as const) {
    for (let i = 0; i < uniq.length; i += 80) {
      const rows = await d.select({ id: table.id, name: table.name }).from(table).where(and(eq(table.orgId, orgId), inArray(col, uniq.slice(i, i + 80))));
      for (const r of rows) out.set(r.id, r.name);
    }
  }
  return out;
}

const idsOf = (r: { conditions: { scribeIds: string[]; providerIds: string[]; siteIds: string[] } }) => [...r.conditions.scribeIds, ...r.conditions.providerIds, ...r.conditions.siteIds];

/** Ids picked in conditions must be this org's, and providers must be ones the person sees. */
async function checkIds(c: Parameters<typeof providerScope>[0], input: { conditions: { scribeIds: string[]; providerIds: string[]; siteIds: string[] } }): Promise<boolean> {
  const orgId = c.var.user.orgId;
  const d = db(c.env.DB);
  const { scribeIds, providerIds, siteIds } = input.conditions;
  const count = async (table: typeof schema.scribes | typeof schema.providers | typeof schema.sites, ids: string[]) =>
    ids.length ? Number((await d.select({ n: sql<number>`count(*)` }).from(table).where(and(eq(table.orgId, orgId), inArray(table.id, ids))).get())?.n ?? 0) : 0;
  if ((await count(schema.scribes, scribeIds)) !== scribeIds.length) return false;
  if ((await count(schema.providers, providerIds)) !== providerIds.length) return false;
  if ((await count(schema.sites, siteIds)) !== siteIds.length) return false;
  const scope = await providerScope(c);
  if (scope !== "all" && !providerIds.every((p) => scope.includes(p))) return false;
  const seen = await visibleScribeIds(d, c.var.user);
  return seen === "all" || scribeIds.every((s) => seen.has(s));
}

/** A rule's tasks can go to someone else only from a senior role, and only to an active Chief Scribe or Senior Chief. */
async function checkAssignee(c: { env: AppEnv["Bindings"]; var: { user: SessionUser } }, input: { task: { assignTo: string | null } }): Promise<boolean> {
  if (!input.task.assignTo) return true;
  if (!allowed(c.var.user, "assign_tasks")) return false;
  return !!(await activeAssignee(c.env, c.var.user.orgId, input.task.assignTo));
}
const BAD_ASSIGNEE = { error: "invalid_input", message: "Rules can only give tasks to an active Chief Scribe or Senior Chief Scribe." } as const;

export const taskRuleRoutes = new Hono<AppEnv>()
  .get("/", requireAdmin(), async (c) => {
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    const rows = await d.select().from(t).where(and(eq(t.orgId, orgId), eq(t.ownerUserId, userId))).orderBy(t.position, t.createdAt);
    const parsed = rows.flatMap((r) => {
      const p = TaskRuleInput.safeParse({ name: r.name, trigger: r.trigger, conditions: r.conditions, task: r.task, enabled: r.enabled });
      return p.success ? [{ row: r, rule: p.data }] : [];
    });
    const ids = parsed.map((p) => p.row.id).concat("-");
    const stats = await d
      .select({ ruleId: schema.taskRuleHits.ruleId, n: sql<number>`count(*)`, last: sql<string | null>`max(${schema.taskRuleHits.createdAt})` })
      .from(schema.taskRuleHits)
      .where(and(inArray(schema.taskRuleHits.ruleId, ids.slice(0, 80)), eq(schema.taskRuleHits.acted, true)))
      .groupBy(schema.taskRuleHits.ruleId);
    const by = new Map(stats.map((s) => [s.ruleId, s]));
    const nm = await names(c, orgId, parsed.flatMap((p) => idsOf(p.rule)));
    const assignees = [...new Set(parsed.flatMap((p) => (p.rule.task.assignTo ? [p.rule.task.assignTo] : [])))];
    if (assignees.length)
      for (const u of await d.select({ id: schema.users.id, name: schema.users.name }).from(schema.users).where(and(eq(schema.users.orgId, orgId), inArray(schema.users.id, assignees))))
        nm.set(u.id, u.name);
    return c.json(
      parsed.map(({ row, rule }) => ({
        ...rule,
        id: row.id,
        kind: row.kind,
        position: row.position,
        assignToName: rule.task.assignTo ? nm.get(rule.task.assignTo) ?? null : null,
        sentence:
          row.kind === "ai_watch" && rule.conditions.aiAsk === AI_WATCH_ASK
            ? `AI reads email from scribes, providers and leadership${rule.conditions.addresses.length ? ` (also ${rule.conditions.addresses.join(", ")})` : ""} and adds a task when something needs you. Announcements become FYI tasks.`
            : row.kind === "ai_watch_chat" && rule.conditions.aiAsk === AI_WATCH_CHAT_ASK
              ? "AI reads direct messages to you and chat messages that @mention you, and adds a task when something needs you."
              : taskRuleSentence(rule, (id) => nm.get(id)),
        fired: Number(by.get(row.id)?.n ?? 0),
        lastFiredAt: by.get(row.id)?.last ?? null,
        createdAt: row.createdAt,
      })) satisfies TaskRuleView[],
    );
  })
  /** Choices for the rule editor: scribes, the person's providers, and sites. */
  .get("/options", requireAdmin(), async (c) => {
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const pf = await providerFilter(c, schema.providers.id);
    const seen = await visibleScribeIds(d, c.var.user);
    const [allScribes, providers, sites] = await Promise.all([
      d.select({ id: schema.scribes.id, name: schema.scribes.name }).from(schema.scribes).where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.active, true))).orderBy(schema.scribes.name),
      d.select({ id: schema.providers.id, name: schema.providers.name }).from(schema.providers).where(and(eq(schema.providers.orgId, orgId), pf)).orderBy(schema.providers.name),
      d.select({ id: schema.sites.id, name: schema.sites.name }).from(schema.sites).where(eq(schema.sites.orgId, orgId)).orderBy(schema.sites.name),
    ]);
    // The Client wall (docs/adr/0035): a Chief Scribe only picks from the scribes they see.
    const scribes = seen === "all" ? allScribes : allScribes.filter((s) => seen.has(s.id));
    // Senior roles can give a rule's tasks to a chief, as on the Tasks page.
    const assignees = allowed(c.var.user, "assign_tasks")
      ? await d
          .select({ id: schema.users.id, name: schema.users.name })
          .from(schema.users)
          .where(and(eq(schema.users.orgId, orgId), inArray(schema.users.role, ["chief_scribe", "senior_chief"]), isNull(schema.users.removedAt)))
          .orderBy(schema.users.name)
      : [];
    return c.json({ scribes, providers, sites, assignees });
  })
  .get("/inbox", requireAdmin(), async (c) => {
    const { orgId, userId } = c.var.user;
    const which = await ruleInboxFor(c.env, orgId, userId);
    const row = await db(c.env.DB).select().from(schema.ruleInboxes).where(and(eq(schema.ruleInboxes.userId, userId), eq(schema.ruleInboxes.orgId, orgId))).get();
    return c.json({ source: which?.source ?? null, email: which?.email ?? null, lastCheckedAt: row?.lastRunAt ?? null, error: row?.lastError ?? null } satisfies TaskRuleInboxView);
  })
  /** Full-page navigation from first sign-in or Settings > You: Google consent for read-only Gmail. Comes back through /api/email/google/callback. */
  .get("/google/connect", requireAdmin(), async (c) => {
    // Multi-company: the state names this company's address, so the root can send Google's answer back (docs/adr/0067).
    const state = await oauthState(c, generateState());
    const verifier = generateCodeVerifier();
    const url = googleClient(c.env).createAuthorizationURL(state, verifier, [...RULE_INBOX_SCOPES]);
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent select_account");
    url.searchParams.set("login_hint", c.var.user.email);
    const opts = { httpOnly: true, secure: c.env.API_URL.startsWith("https"), sameSite: "Lax" as const, path: "/", maxAge: 600 };
    setCookie(c, "so_gconnect_state", state, opts);
    setCookie(c, "so_gconnect_verifier", verifier, opts);
    const from = c.req.query("from");
    setCookie(c, INBOX_PURPOSE_COOKIE, from === "signin" ? "task_rules_signin" : from === "today" ? "task_rules_today" : "task_rules", opts);
    return c.redirect(url.toString());
  })
  .delete("/google", requireAdmin(), async (c) => {
    await disconnectOwnInbox(c.env, c.var.user.orgId, c.var.user.userId);
    return c.body(null, 204);
  })
  /** Shows what a rule (saved or not) would have caught lately: events now, or the last 7 days of email. Adds nothing. */
  .post("/test", requireAdmin(), async (c) => {
    const input = TaskRuleInput.parse(await c.req.json());
    const { orgId, userId, role } = c.var.user;
    if (!(await checkIds(c, input))) return c.json({ error: "invalid_input", message: "Choose scribes, providers and sites from the lists." }, 400);
    const now = new Date();
    const rule: LoadedRule = { ...input, id: "test", position: 0, ownerUserId: userId, ownerRole: role, primedAt: null, createdAt: new Date(now.getTime() - 7 * 86_400_000).toISOString() };
    const res: TaskRuleTestResult = { checked: 0, matches: [], note: null };
    if (isChatTrigger(input.trigger)) {
      // The last 7 days of direct messages and @mentions to this person.
      const rows = await chatMessagesFor(c.env, orgId, userId, rule.createdAt);
      const who = await chatSenders(c.env, orgId, [...new Set(rows.map((r) => r.authorUserId))]);
      let aiReads = 0;
      const ask: AskAi = async (r, f) => (aiReads++ < TEST_AI_READS ? askAi(c.env.AI, r.conditions.aiAsk!, { ...aiEmail(f, r), subject: "Chat message" }) : "limit");
      for (const batch of chatBatches(rows)) {
        const first = batch[0]!;
        const text = batch.map((r) => r.body).join("\n");
        res.checked++;
        if (isTrivial(text)) continue;
        const s = who.get(first.authorUserId);
        const facts = { fromEmail: s?.email ?? null, fromName: first.authorName, sender: s?.sender ?? null, subject: "", body: text, automatic: false };
        for (const v of await matchMessage([rule], facts, first.createdAt, async () => text, ask))
          if (v.outcome === "match") res.matches.push({ key: first.id, title: v.written?.title ?? fillTaskTitle(input.task.title, { sender: first.authorName }), when: first.createdAt });
        if (res.matches.length >= 10) break;
      }
      if (input.conditions.aiAsk && aiReads > TEST_AI_READS) res.note = `AI read the first ${TEST_AI_READS} conversations that passed your other checks.`;
      if (!res.matches.length) res.note = `None of your last ${res.checked} conversations match.${res.note ? ` ${res.note}` : ""}`;
      return c.json(res);
    }
    if (!isMessageTrigger(input.trigger)) {
      const scope = await providerScope(c);
      const matches = await findMatches(c.env, orgId, input.trigger as RuleTrigger, now);
      const shiftIds = matches.flatMap((m) => (m.shiftId ? [m.shiftId] : []));
      const shifts = new Map(
        (shiftIds.length ? await db(c.env.DB).select({ id: schema.shifts.id, providerId: schema.shifts.providerId, siteId: schema.shifts.siteId }).from(schema.shifts).where(inArray(schema.shifts.id, shiftIds.slice(0, 200))) : []).map((s) => [s.id, s]),
      );
      res.checked = matches.length;
      for (const m of matches) {
        const s = m.shiftId ? shifts.get(m.shiftId) : undefined;
        const facts = { scribeId: m.scribeId, providerId: s?.providerId ?? null, siteId: s?.siteId ?? null };
        // A chief's test leaves out shift events outside their divisions; the engine also checks scribe-only events.
        if (scope !== "all" && m.shiftId && !(facts.providerId && scope.includes(facts.providerId))) continue;
        if (!eventMatches(input.conditions, facts)) continue;
        res.matches.push({ key: m.key, title: fillTaskTitle(input.task.title, { event: m.title }), when: null });
        if (res.matches.length >= 10) break;
      }
      if (!res.matches.length) res.note = res.checked ? "Nothing that's happening now matches. The rule acts on new events from now on." : "Nothing like this is happening right now. The rule acts on new events from now on.";
      return c.json(res);
    }
    const inbox = await openRuleInbox(c.env, orgId, userId);
    if (!inbox) return c.json({ ...res, note: "Connect your Gmail first, then test again." });
    try {
      const after = Math.floor(now.getTime() / 1000) - 7 * 86_400;
      const ids = (await inbox.reader.list(after, 15)).slice(0, 15);
      const dir = await senderDirectory(c.env, orgId);
      let bodies = 0;
      let aiReads = 0;
      // A test lets AI read at most 5 emails, so trying a rule doesn't use up the day's AI reads.
      const ask: AskAi = async (r, f) => (aiReads++ < TEST_AI_READS ? askAi(c.env.AI, r.conditions.aiAsk!, aiEmail(f, r)) : "limit");
      for (const id of ids) {
        const h = await inbox.reader.headers(id);
        res.checked++;
        const hit = await matchEmail([rule], h, dir, async () => (bodies++ < 5 ? inbox.reader.body(id) : ""), ask);
        for (const v of hit) if (v.outcome === "match") res.matches.push({ key: id, title: v.written?.title ?? emailTaskTitle(rule, v.facts), when: h.receivedAt });
      }
      if (input.conditions.aiAsk && aiReads > TEST_AI_READS) res.note = `AI read the first ${TEST_AI_READS} emails that passed your other checks.`;
      if (!res.matches.length) res.note = `None of your last ${res.checked} emails match.${res.note ? ` ${res.note}` : ""}`;
    } catch (e) {
      res.note = e instanceof Error && e.name === "GoogleNotConnectedError" ? e.message : "Couldn't read your inbox. Try again in a minute.";
    }
    return c.json(res);
  })
  .post("/", requireAdmin(), async (c) => {
    const input = TaskRuleInput.parse(await c.req.json());
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    const n = await d.select({ n: sql<number>`count(*)` }).from(t).where(and(eq(t.orgId, orgId), eq(t.ownerUserId, userId))).get();
    if (Number(n?.n ?? 0) >= MAX_RULES_PER_PERSON) return c.json({ error: "too_many", message: `You have ${MAX_RULES_PER_PERSON} rules already. Delete one first.` }, 400);
    if (!(await checkIds(c, input))) return c.json({ error: "invalid_input", message: "Choose scribes, providers and sites from the lists." }, 400);
    if (!(await checkAssignee(c, input))) return c.json(BAD_ASSIGNEE, 400);
    const id = newId("trl");
    const last = await d.select({ p: max(t.position) }).from(t).where(and(eq(t.orgId, orgId), eq(t.ownerUserId, userId))).get();
    const position = last?.p == null ? 0 : Number(last.p) + 1;
    await d.insert(t).values({ id, orgId, ownerUserId: userId, name: input.name, trigger: input.trigger, conditions: input.conditions, task: input.task, enabled: input.enabled, position });
    setActivity(c, { entityId: id, subject: input.name });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task_rule", id, op: "create" }));
    return c.json({ id }, 201);
  })
  /**
   * "AI watches my inbox and chat": one switch with an Email box and a Chat box (docs/adr/0037, 0038).
   * Each box is one rule of the person's own (kind ai_watch / ai_watch_chat), run after their other rules.
   */
  .get("/ai-watch", requireAdmin(), async (c) => {
    const { orgId, userId } = c.var.user;
    const rows = await db(c.env.DB).select({ id: t.id, kind: t.kind, enabled: t.enabled, conditions: t.conditions }).from(t).where(and(eq(t.orgId, orgId), eq(t.ownerUserId, userId), inArray(t.kind, ["ai_watch", "ai_watch_chat"])));
    const mail = rows.find((r) => r.kind === "ai_watch");
    const chat = rows.find((r) => r.kind === "ai_watch_chat");
    const leaders = (mail?.conditions as { addresses?: string[] } | undefined)?.addresses ?? [];
    return c.json({ enabled: !!mail?.enabled || !!chat?.enabled, email: !!mail?.enabled, chat: !!chat?.enabled, ruleId: mail?.id ?? null, chatRuleId: chat?.id ?? null, leaders, perDay: TASK_RULE_AI_PER_DAY });
  })
  .put("/ai-watch", requireAdmin(), async (c) => {
    const { orgId, userId } = c.var.user;
    const body = (await c.req.json()) as { enabled?: unknown; email?: unknown; chat?: unknown; leaders?: unknown };
    const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
    // "enabled" turns both boxes on or off; "email" and "chat" set one each.
    const wantEmail = flag(body.email) ?? flag(body.enabled);
    const wantChat = flag(body.chat) ?? flag(body.enabled);
    if (wantEmail === undefined && wantChat === undefined && !Array.isArray(body.leaders)) return c.json({ error: "invalid_input" }, 400);
    const d = db(c.env.DB);
    const rows = await d.select({ id: t.id, kind: t.kind, enabled: t.enabled, conditions: t.conditions }).from(t).where(and(eq(t.orgId, orgId), eq(t.ownerUserId, userId), inArray(t.kind, ["ai_watch", "ai_watch_chat"])));
    const mail = rows.find((r) => r.kind === "ai_watch");
    const chat = rows.find((r) => r.kind === "ai_watch_chat");
    const before = (mail?.conditions as { addresses?: string[] } | undefined)?.addresses ?? [];
    // Leadership addresses and @domains, beyond managers on the Roster team. Checked like any rule's addresses.
    const parsed = TaskRuleInput.safeParse(aiWatchRule(Array.isArray(body.leaders) ? body.leaders.filter((x): x is string => typeof x === "string") : before));
    if (!parsed.success) return c.json({ error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Check the addresses." }, 400);
    const leaders = parsed.data.conditions.addresses;
    const upsert = async (kind: "ai_watch" | "ai_watch_chat", row: typeof mail, want: boolean | undefined, input: ReturnType<typeof TaskRuleInput.parse>, set: object = {}) => {
      if (row) {
        await d.update(t).set({ ...(want === undefined ? {} : { enabled: want }), ...set, updatedAt: nowIso() }).where(eq(t.id, row.id));
        return { id: row.id, on: want ?? row.enabled };
      }
      if (!want) return { id: null, on: false };
      const id = newId("trl");
      // Runs after the person's own rules, so a specific rule still wins.
      const last = await d.select({ p: max(t.position) }).from(t).where(and(eq(t.orgId, orgId), eq(t.ownerUserId, userId))).get();
      await d.insert(t).values({ id, orgId, ownerUserId: userId, kind, name: input.name, trigger: input.trigger, conditions: input.conditions, task: input.task, enabled: true, position: last?.p == null ? 0 : Number(last.p) + 1 });
      return { id, on: true };
    };
    const e = await upsert("ai_watch", mail, wantEmail, parsed.data, mail ? { conditions: { ...(mail.conditions as object), addresses: leaders } } : {});
    const ch = await upsert("ai_watch_chat", chat, wantChat, TaskRuleInput.parse(aiWatchChatRule()));
    const any = e.id ?? ch.id;
    if (any) {
      setActivity(c, { entityId: any, subject: `AI watches my inbox and chat: email ${e.on ? "on" : "off"}, chat ${ch.on ? "on" : "off"}` });
      c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task_rule", id: any, op: "update" }));
    }
    return c.json({ enabled: e.on || ch.on, email: e.on, chat: ch.on, ruleId: e.id, chatRuleId: ch.id, leaders, perDay: TASK_RULE_AI_PER_DAY });
  })
  /** Sets the order rules run in: for one email, only the first rule that matches adds a task. */
  .post("/reorder", requireAdmin(), async (c) => {
    const { orgId, userId } = c.var.user;
    const body = (await c.req.json()) as { ids?: unknown };
    const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is string => typeof x === "string").slice(0, MAX_RULES_PER_PERSON) : [];
    const d = db(c.env.DB);
    const mine = new Set((await d.select({ id: t.id }).from(t).where(and(eq(t.orgId, orgId), eq(t.ownerUserId, userId)))).map((r) => r.id));
    if (!ids.length || ids.length !== mine.size || !ids.every((id) => mine.has(id))) return c.json({ error: "invalid_input", message: "Send every one of your rules, in the new order." }, 400);
    for (const [i, id] of ids.entries()) await d.update(t).set({ position: i }).where(eq(t.id, id));
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task_rule", id: ids[0]!, op: "update" }));
    return c.json({ ok: true });
  })
  /** What a rule did lately: tasks it added and what it skipped, newest first. Emails that just didn't match are left out. */
  .get("/:id/activity", requireAdmin(), async (c) => {
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    const id = c.req.param("id");
    const row = await d.select({ id: t.id }).from(t).where(and(eq(t.id, id), eq(t.orgId, orgId), eq(t.ownerUserId, userId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    const h = schema.taskRuleHits;
    const rows = await d
      .select({ at: h.createdAt, outcome: h.outcome, taskId: h.taskId, taskTitle: schema.tasks.title, taskStatus: schema.tasks.status, key: h.key })
      .from(h)
      .leftJoin(schema.tasks, eq(schema.tasks.id, h.taskId))
      .where(and(eq(h.ruleId, id), ne(h.outcome, "no_match"), ne(h.outcome, "baseline")))
      .orderBy(desc(h.createdAt))
      .limit(25);
    // A conversation marker repeats its task's row; show the task once.
    const out = rows
      .filter((r) => !r.key.startsWith("th:"))
      .slice(0, 20)
      .map((r) => ({ at: r.at, outcome: r.outcome as TaskRuleOutcome, taskId: r.taskTitle ? r.taskId : null, taskTitle: r.taskTitle ?? null, taskStatus: r.taskStatus ?? null }));
    return c.json(out satisfies TaskRuleActivity[]);
  })
  .patch("/:id", requireAdmin(), async (c) => {
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    const id = c.req.param("id");
    const row = await d.select().from(t).where(and(eq(t.id, id), eq(t.orgId, orgId), eq(t.ownerUserId, userId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    const body = (await c.req.json()) as Record<string, unknown>;
    if (Object.keys(body).length === 1 && typeof body.enabled === "boolean") {
      await d.update(t).set({ enabled: body.enabled, updatedAt: nowIso() }).where(eq(t.id, id));
    } else {
      const input = TaskRuleInput.parse(body);
      if (!(await checkIds(c, input))) return c.json({ error: "invalid_input", message: "Choose scribes, providers and sites from the lists." }, 400);
      if (!(await checkAssignee(c, input))) return c.json(BAD_ASSIGNEE, 400);
      // A new trigger starts fresh: its first run only records what already matches.
      const fresh = input.trigger !== row.trigger;
      await d
        .update(t)
        .set({ name: input.name, trigger: input.trigger, conditions: input.conditions, task: input.task, enabled: input.enabled, updatedAt: nowIso(), ...(fresh ? { primedAt: null } : {}) })
        .where(eq(t.id, id));
      if (fresh) await d.delete(schema.taskRuleHits).where(eq(schema.taskRuleHits.ruleId, id));
    }
    setActivity(c, { entityId: id, subject: row.name });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task_rule", id, op: "update" }));
    return c.json({ ok: true });
  })
  .delete("/:id", requireAdmin(), async (c) => {
    const { orgId, userId } = c.var.user;
    const res = await db(c.env.DB)
      .delete(t)
      .where(and(eq(t.id, c.req.param("id")), eq(t.orgId, orgId), eq(t.ownerUserId, userId)))
      .returning({ id: t.id, name: t.name });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    setActivity(c, { entityId: res[0].id, subject: res[0].name });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "task_rule", id: res[0].id, op: "delete" }));
    return c.body(null, 204);
  });

/** Used by the shared Google callback: true when this Google consent connects one person's Gmail for Task rules. */
export const isTaskRulesConnect = (c: Parameters<typeof getCookie>[0]) => getCookie(c, INBOX_PURPOSE_COOKIE)?.startsWith("task_rules") ?? false;
/** Where Google sends people back: the app after sign-in, Today when asked from its schedule, else Settings > You. */
export const taskRulesReturnPath = (c: Parameters<typeof getCookie>[0]) => {
  const purpose = getCookie(c, INBOX_PURPOSE_COOKIE);
  return purpose === "task_rules_signin" ? "/" : purpose === "task_rules_today" ? "/today?" : "/settings?page=you&";
};
