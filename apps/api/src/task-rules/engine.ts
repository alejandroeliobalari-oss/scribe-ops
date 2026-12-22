/**
 * Task rules engine (docs/adr/0037). Runs every 5 minutes from the assistant cron. Each enabled
 * rule adds a Task for its owner, once per email or event:
 * - Email rules read the owner's inbox (task-rules/inbox.ts), headers first; the body is fetched
 *   only when a rule looks for words in it, held in memory, and never stored. Only mail received
 *   after the rule was made counts.
 * - Event rules reuse the team rules' finders (automation/rules.ts). A rule's first run only
 *   records what already matches. A Chief Scribe's rule only sees events in their Divisions.
 * Free plan limits (50 calls, 10 ms CPU a run) keep each run small: the rest waits 5 minutes.
 */
import { and, eq, gte, inArray, isNull, like, lt, sql } from "drizzle-orm";
import {
  TASK_RULE_HOURLY_CAP,
  TaskRuleInput,
  blockedAsAutomatic,
  emailMatches,
  eventMatches,
  fillTaskTitle,
  isEmailTrigger,
  isChatTrigger,
  isMessageTrigger,
  needsBody,
  isLeader,
  MANAGER_ROLES,
  safeSubject,
  seesAllDivisions,
  senderMatches,
  type EmailFacts,
  type RuleTrigger,
  type TaskRule,
  type TaskRuleOutcome,
  TASK_RULE_AI_PER_DAY,
} from "@scribe-ops/shared";
import { db, newId, schema } from "../db/client";
import type { AiRunner } from "../assistant/extract";
import { askAi, type AiEmail, type AiTask } from "./ai";
import { runChatRules } from "./chat";
import type { Bindings } from "../env";
import { emitLive } from "../live/hub";
import { notify } from "../notifications/notify";
import { findMatches, plan, type RuleMatch } from "../automation/rules";
import { addDays, dateIn } from "../assistant/util";
import { GoogleNotConnectedError } from "../google/token";
import { GmailError, type MessageHeaders } from "../assistant/gmail";
import { openRuleInbox, type RuleInbox } from "./inbox";
import { orgZone } from "../org-zone";

/** Gmail calls one org's run may make, across everyone's inboxes. */
export const GMAIL_CALLS_PER_RUN = 24;
const MESSAGES_PER_INBOX = 10;
const FIRST_LOOKBACK_S = 86_400;
const OVERLAP_S = 120;

export interface LoadedRule extends TaskRule {
  id: string;
  ownerUserId: string;
  ownerRole: string;
  primedAt: string | null;
  createdAt: string;
  position: number;
}

export interface EngineDeps {
  inbox(env: Bindings, orgId: string, userId: string): Promise<RuleInbox | null>;
  /** Workers AI for "Let AI decide" rules; defaults to env.AI. */
  ai?: AiRunner;
}
const DEFAULT_DEPS: EngineDeps = { inbox: openRuleInbox };

export async function loadRules(env: Bindings, orgId: string, where: { ruleId?: string } = {}): Promise<LoadedRule[]> {
  const t = schema.taskRules;
  const rows = await db(env.DB)
    .select({ r: t, role: schema.users.role })
    .from(t)
    .innerJoin(schema.users, eq(schema.users.id, t.ownerUserId))
    .where(and(eq(t.orgId, orgId), isNull(schema.users.removedAt), where.ruleId ? eq(t.id, where.ruleId) : eq(t.enabled, true)))
    // Each person's rules run in their order (like Zammad's and mail filters' rule order).
    .orderBy(t.ownerUserId, t.position, t.createdAt);
  const out: LoadedRule[] = [];
  for (const { r, role } of rows) {
    const parsed = TaskRuleInput.safeParse({ name: r.name, trigger: r.trigger, conditions: r.conditions, task: r.task, enabled: r.enabled });
    if (!parsed.success) continue;
    out.push({ ...parsed.data, id: r.id, ownerUserId: r.ownerUserId, ownerRole: role, primedAt: r.primedAt, createdAt: r.createdAt, position: r.position });
  }
  return out;
}

// ---- who may see what ----------------------------------------------------------

interface OwnerScope {
  providers: "all" | Set<string>;
  /** Scribes with shifts for those providers lately (for events with no shift, like a probation). */
  scribes: "all" | Set<string>;
}

async function ownerScope(env: Bindings, orgId: string, rule: LoadedRule, now: Date): Promise<OwnerScope> {
  const d = db(env.DB);
  let providerIds: string[];
  if (seesAllDivisions(rule.ownerRole as never)) {
    const clients = rule.ownerRole === "senior_chief"
      ? (await d.select({ id: schema.managerClients.clientId }).from(schema.managerClients).where(eq(schema.managerClients.userId, rule.ownerUserId))).map((r) => r.id)
      : [];
    if (!clients.length) return { providers: "all", scribes: "all" };
    const rows = await d
      .select({ id: schema.providers.id, clientId: schema.divisions.clientId })
      .from(schema.providers)
      .leftJoin(schema.divisions, eq(schema.divisions.id, schema.providers.divisionId))
      .where(eq(schema.providers.orgId, orgId));
    providerIds = rows.filter((r) => !r.clientId || clients.includes(r.clientId)).map((r) => r.id);
  } else {
    const divisions = (await d.select({ id: schema.managerDivisions.divisionId }).from(schema.managerDivisions).where(eq(schema.managerDivisions.userId, rule.ownerUserId))).map((r) => r.id);
    providerIds = divisions.length
      ? (await d.select({ id: schema.providers.id }).from(schema.providers).where(and(eq(schema.providers.orgId, orgId), inArray(schema.providers.divisionId, divisions)))).map((r) => r.id)
      : [];
  }
  const scribes = new Set<string>();
  for (let i = 0; i < providerIds.length; i += 80) {
    const rows = await d
      .selectDistinct({ id: schema.shifts.scribeId })
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.orgId, orgId),
          inArray(schema.shifts.providerId, providerIds.slice(i, i + 80)),
          gte(schema.shifts.startsAt, new Date(now.getTime() - 60 * 86_400_000).toISOString()),
          lt(schema.shifts.startsAt, new Date(now.getTime() + 30 * 86_400_000).toISOString()),
        ),
      );
    for (const r of rows) if (r.id) scribes.add(r.id);
  }
  return { providers: new Set(providerIds), scribes };
}

interface EventFacts extends RuleMatch {
  providerId: string | null;
  siteId: string | null;
  scribeName: string | null;
}

function visible(scope: OwnerScope, m: EventFacts): boolean {
  if (scope.providers === "all") return true;
  if (m.shiftId) return !!m.providerId && scope.providers.has(m.providerId);
  return !!m.scribeId && scope.scribes !== "all" && scope.scribes.has(m.scribeId);
}

async function enrich(env: Bindings, matches: RuleMatch[]): Promise<EventFacts[]> {
  const d = db(env.DB);
  const shiftIds = [...new Set(matches.flatMap((m) => (m.shiftId ? [m.shiftId] : [])))];
  const scribeIds = [...new Set(matches.flatMap((m) => (m.scribeId ? [m.scribeId] : [])))];
  const shifts = new Map<string, { providerId: string; siteId: string }>();
  for (let i = 0; i < shiftIds.length; i += 80) {
    const rows = await d.select({ id: schema.shifts.id, providerId: schema.shifts.providerId, siteId: schema.shifts.siteId }).from(schema.shifts).where(inArray(schema.shifts.id, shiftIds.slice(i, i + 80)));
    for (const r of rows) shifts.set(r.id, r);
  }
  const names = new Map<string, string>();
  for (let i = 0; i < scribeIds.length; i += 80) {
    const rows = await d.select({ id: schema.scribes.id, name: schema.scribes.name }).from(schema.scribes).where(inArray(schema.scribes.id, scribeIds.slice(i, i + 80)));
    for (const r of rows) names.set(r.id, r.name);
  }
  return matches.map((m) => {
    const s = m.shiftId ? shifts.get(m.shiftId) : undefined;
    return { ...m, providerId: s?.providerId ?? null, siteId: s?.siteId ?? null, scribeName: m.scribeId ? names.get(m.scribeId) ?? null : null };
  });
}

// ---- acting ------------------------------------------------------------------

interface NewTask {
  key: string;
  title: string;
  scribeId: string | null;
  providerId: string | null;
  shiftId: string | null;
  gmailMessageId: string | null;
  /** "th:<threadId>" when the rule makes one task per conversation. */
  threadKey?: string | null;
  /** What AI wrote for a "Let AI decide" rule; empty parts fall back to the rule's own. */
  written?: AiTask;
  /** Chat rules (docs/adr/0038): the message the task came from. */
  chatMessageId?: string | null;
}

/** Records what a rule did with an email or event, without adding a task. */
export async function recordHit(env: Bindings, ruleId: string, key: string, outcome: TaskRuleOutcome, usedAi = false): Promise<void> {
  await db(env.DB).insert(schema.taskRuleHits).values({ ruleId, key, acted: false, outcome, usedAi }).onConflictDoNothing();
}

/** Tasks this rule added in the hour before `now` (the flood cap). */
async function tasksLastHour(env: Bindings, ruleId: string, now: Date): Promise<number> {
  const h = schema.taskRuleHits;
  const row = await db(env.DB)
    .select({ n: sql<number>`count(*)` })
    .from(h)
    .where(and(eq(h.ruleId, ruleId), eq(h.outcome, "task"), gte(h.createdAt, new Date(now.getTime() - 3_600_000).toISOString())))
    .get();
  return Number(row?.n ?? 0);
}

/**
 * The guard before a task is made (RT's "Prepare" step): the flood cap, then the hit is recorded
 * first so two overlapping runs never add the same task twice. Only then is the task created.
 */
export async function addTask(env: Bindings, orgId: string, rule: LoadedRule, t: NewTask, now: Date): Promise<string | null> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  if ((await tasksLastHour(env, rule.id, now)) >= TASK_RULE_HOURLY_CAP) {
    await recordHit(env, rule.id, t.key, "capped");
    const hour = now.toISOString().slice(0, 13);
    await notify(env, {
      orgId,
      to: { userIds: [rule.ownerUserId] },
      kind: "task_rule",
      title: `“${rule.name}” matched over ${TASK_RULE_HOURLY_CAP} times this hour`,
      body: "It stopped adding tasks until the hour is up. Narrow the rule so it catches less.",
      link: "/tasks/rules",
      dedupeKey: `trule_cap:${rule.id}:${hour}`,
    });
    return null;
  }
  const hit = await d.insert(schema.taskRuleHits).values({ ruleId: rule.id, key: t.key, acted: true, outcome: "task", usedAi: !!t.written }).onConflictDoNothing().returning({ key: schema.taskRuleHits.key });
  if (!hit[0]) return null;
  // A senior role's rule can give its tasks to a Chief Scribe (or the Senior Chief), as Tasks can.
  const assignee = rule.task.assignTo && seesAllDivisions(rule.ownerRole as never) ? await activeAssignee(env, orgId, rule.task.assignTo) : null;
  const id = newId("tsk");
  // An FYI (a general announcement) has no due date.
  const due = t.written?.fyi ? null : (t.written?.dueInDays ?? rule.task.dueInDays);
  await d.insert(schema.tasks).values({
    id,
    orgId,
    title: t.written?.title ?? t.title,
    details: t.written?.details ?? rule.task.details ?? `Added by your rule “${rule.name}”.`,
    dueDate: due === null ? null : addDays(dateIn(now, zone), due),
    source: t.chatMessageId ? "chat" : "rule",
    ruleId: rule.id,
    createdBy: rule.ownerUserId,
    assignedTo: assignee?.id ?? null,
    assignedBy: assignee ? rule.ownerUserId : null,
    scribeId: t.scribeId,
    providerId: t.providerId,
    shiftId: t.shiftId,
    gmailMessageId: t.gmailMessageId,
    chatMessageId: t.chatMessageId ?? null,
    // AI wrote it: the Tasks page asks the person to keep or dismiss it.
    aiReview: !!t.written,
  });
  await d.update(schema.taskRuleHits).set({ taskId: id }).where(and(eq(schema.taskRuleHits.ruleId, rule.id), eq(schema.taskRuleHits.key, t.key)));
  if (t.threadKey) await d.insert(schema.taskRuleHits).values({ ruleId: rule.id, key: t.threadKey, acted: false, outcome: "same_conversation", taskId: id }).onConflictDoNothing();
  await emitLive(env, orgId, { entity: "task", id, op: "create" });
  if (assignee)
    await notify(env, { orgId, to: { userIds: [assignee.id] }, kind: "task_assigned", title: `A rule gave you a task`, body: t.title, link: `/tasks?task=${id}`, dedupeKey: `task_assigned:${id}:${assignee.id}` });
  if (rule.task.notify)
    await notify(env, { orgId, to: { userIds: [rule.ownerUserId] }, kind: "task_rule", title: t.title, body: `From your rule “${rule.name}”.`, link: `/tasks?task=${id}`, dedupeKey: `trule:${rule.id}:${t.key}` });
  return id;
}

/** An active Chief Scribe or Senior Chief Scribe a task can be given to (same roles as on the Tasks page). */
export async function activeAssignee(env: Bindings, orgId: string, userId: string): Promise<{ id: string; name: string } | null> {
  const u = await db(env.DB)
    .select({ id: schema.users.id, name: schema.users.name })
    .from(schema.users)
    .where(and(eq(schema.users.id, userId), eq(schema.users.orgId, orgId), inArray(schema.users.role, ["chief_scribe", "senior_chief"]), isNull(schema.users.removedAt)))
    .get();
  return u ?? null;
}

async function runEventRules(env: Bindings, orgId: string, rules: LoadedRule[], now: Date): Promise<number> {
  const d = db(env.DB);
  const hits = schema.taskRuleHits;
  const cache = new Map<RuleTrigger, Promise<EventFacts[]>>();
  let added = 0;
  for (const rule of rules) {
    const trigger = rule.trigger as RuleTrigger;
    if (!cache.has(trigger)) cache.set(trigger, findMatches(env, orgId, trigger, now).then((m) => enrich(env, m)));
    const scope = await ownerScope(env, orgId, rule, now);
    const matches = (await cache.get(trigger)!).filter((m) => visible(scope, m) && eventMatches(rule.conditions, m));
    const seen = new Set((await d.select({ key: hits.key }).from(hits).where(eq(hits.ruleId, rule.id))).map((h) => h.key));
    const p = plan(matches, seen, trigger, !!rule.primedAt);
    for (const m of p.act.slice(0, 20)) {
      const id = await addTask(env, orgId, rule, { key: m.key, title: fillTaskTitle(rule.task.title, { event: m.title, scribe: m.scribeName ?? "" }), scribeId: m.scribeId, providerId: m.providerId, shiftId: m.shiftId, gmailMessageId: null }, now);
      if (id) added++;
    }
    for (let i = 0; i < p.record.length; i += 20)
      await d.insert(hits).values(p.record.slice(i, i + 20).map((m) => ({ ruleId: rule.id, key: m.key, acted: false, outcome: "baseline" }))).onConflictDoNothing();
    for (let i = 0; i < p.forget.length; i += 80) await d.delete(hits).where(and(eq(hits.ruleId, rule.id), inArray(hits.key, p.forget.slice(i, i + 80))));
    if (!rule.primedAt) await d.update(schema.taskRules).set({ primedAt: now.toISOString() }).where(eq(schema.taskRules.id, rule.id));
  }
  return added;
}

// ---- email -------------------------------------------------------------------

export interface SenderDirectory {
  lookup(email: string | null): EmailFacts["sender"];
}

export async function senderDirectory(env: Bindings, orgId: string): Promise<SenderDirectory> {
  const d = db(env.DB);
  const map = new Map<string, NonNullable<EmailFacts["sender"]>>();
  for (const p of await d.select({ id: schema.providers.id, name: schema.providers.name, email: schema.providers.email }).from(schema.providers).where(eq(schema.providers.orgId, orgId)))
    if (p.email) map.set(p.email.toLowerCase(), { type: "provider", id: p.id, name: p.name });
  // Managers on the Roster team are leadership; providers and scribes win when an address is on both.
  for (const u of await d.select({ id: schema.users.id, name: schema.users.name, email: schema.users.email }).from(schema.users).where(and(eq(schema.users.orgId, orgId), isNull(schema.users.removedAt), inArray(schema.users.role, MANAGER_ROLES))))
    if (u.email && !map.has(u.email.toLowerCase())) map.set(u.email.toLowerCase(), { type: "leader", id: u.id, name: u.name });
  // Scribes win when an address is on both.
  for (const s of await d.select({ id: schema.scribes.id, name: schema.scribes.name, a: schema.scribes.personalEmail, b: schema.scribes.workEmail }).from(schema.scribes).where(eq(schema.scribes.orgId, orgId)))
    for (const e of [s.a, s.b]) if (e) map.set(e.toLowerCase(), { type: "scribe", id: s.id, name: s.name });
  return { lookup: (email) => (email ? map.get(email.toLowerCase()) ?? null : null) };
}

export interface EmailVerdict {
  rule: LoadedRule;
  facts: EmailFacts;
  outcome: "match" | "no_match" | "automatic" | "earlier_rule" | "ai_no" | "ai_limit" | "ai_error";
  /** What AI wrote, for a "Let AI decide" rule that matched. */
  written?: AiTask;
  usedAi?: boolean;
}

/** Asks AI about one email for one rule; "limit" when the day's AI reads are used up. */
export type AskAi = (rule: LoadedRule, facts: EmailFacts) => Promise<AiTask | "limit">;

/**
 * Checks one email against one person's rules, in their order. Headers first; the body is fetched
 * at most once, only when a rule whose sender matched looks for words in it (or asks AI), and is
 * never stored. Once a rule matches, later rules are "earlier_rule" and AI isn't asked for them.
 */
export async function matchEmail(rules: LoadedRule[], h: MessageHeaders, dir: SenderDirectory, body: () => Promise<string>, ask?: AskAi): Promise<EmailVerdict[]> {
  const facts: EmailFacts = { fromEmail: h.fromEmail, fromName: h.fromName, sender: dir.lookup(h.fromEmail), subject: h.subject, automatic: h.automatic };
  return matchMessage(rules, facts, h.receivedAt, body, ask);
}

/** One email or chat message against one person's rules, in their order (first match wins). */
export async function matchMessage(rules: LoadedRule[], facts: EmailFacts, receivedAt: string, body: () => Promise<string>, ask?: AskAi): Promise<EmailVerdict[]> {
  const out: EmailVerdict[] = [];
  let matched = false;
  for (const rule of rules) {
    if (receivedAt < rule.createdAt) continue;
    if (!senderMatches(rule.conditions, facts)) {
      out.push({ rule, facts, outcome: "no_match" });
      continue;
    }
    if (blockedAsAutomatic(rule.conditions, facts)) {
      out.push({ rule, facts, outcome: "automatic" });
      continue;
    }
    if (needsBody(rule.conditions, facts)) facts.body = await body();
    if (!emailMatches(rule.conditions, facts)) {
      out.push({ rule, facts, outcome: "no_match" });
      continue;
    }
    if (matched) {
      out.push({ rule, facts, outcome: "earlier_rule" });
      continue;
    }
    if (rule.conditions.aiAsk) {
      if (!ask) {
        out.push({ rule, facts, outcome: "ai_error" });
        continue;
      }
      let answer: AiTask | "limit";
      try {
        answer = await ask(rule, facts);
      } catch (e) {
        console.error("task rules: AI failed", e instanceof Error ? e.message : e);
        out.push({ rule, facts, outcome: "ai_error" });
        continue;
      }
      if (answer === "limit") {
        out.push({ rule, facts, outcome: "ai_limit" });
        continue;
      }
      if (!answer.fits) {
        out.push({ rule, facts, outcome: "ai_no", usedAi: true });
        continue;
      }
      matched = true;
      out.push({ rule, facts, outcome: "match", written: answer, usedAi: true });
      continue;
    }
    matched = true;
    out.push({ rule, facts, outcome: "match" });
  }
  return out;
}

/** The email as AI may read it: sender, subject and the (masked) newest part of the body. */
export function aiEmail(f: EmailFacts, rule: Pick<LoadedRule, "conditions">): AiEmail {
  return {
    from: f.sender?.name ?? f.fromName ?? f.fromEmail ?? "someone",
    kind: isLeader(rule.conditions, f) ? "leadership" : f.sender ? `a ${f.sender.type}` : null,
    subject: f.subject,
    body: f.body ?? "",
  };
}

/** AI reads an org's rules have used today (UTC), toward TASK_RULE_AI_PER_DAY. */
/** `source`: "gm" for email, "cm" for chat; each has its own daily allowance. */
export async function aiReadsToday(env: Bindings, orgId: string, now: Date, source: "gm" | "cm" = "gm"): Promise<number> {
  const h = schema.taskRuleHits;
  const row = await db(env.DB)
    .select({ n: sql<number>`count(*)` })
    .from(h)
    .innerJoin(schema.taskRules, eq(schema.taskRules.id, h.ruleId))
    .where(and(eq(schema.taskRules.orgId, orgId), eq(h.usedAi, true), like(h.key, `${source}:%`), gte(h.createdAt, `${now.toISOString().slice(0, 10)}T00:00:00.000Z`)))
    .get();
  return Number(row?.n ?? 0);
}

export function emailTaskTitle(rule: LoadedRule, f: EmailFacts): string {
  return fillTaskTitle(rule.task.title, { sender: f.sender?.name ?? f.fromName ?? f.fromEmail ?? "someone", subject: safeSubject(f.subject), scribe: f.sender?.type === "scribe" ? f.sender.name : "" });
}

/** Which new inbox messages to look at: Gmail's change history when we have a recent id, else by date. */
async function newMessageIds(inbox: RuleInbox, saved: { historyId: string | null; cursor: number | null }, fallbackAfter: number): Promise<{ ids: string[]; historyId: string | null; calls: number }> {
  if (saved.historyId) {
    try {
      const r = await inbox.reader.addedSince(saved.historyId);
      return r;
    } catch (e) {
      // 404: the id is older than Gmail keeps (about a week). Fall back to a listing by date.
      if (!(e instanceof GmailError && e.status === 404)) throw e;
    }
  }
  const ids = (await inbox.reader.list((saved.cursor ?? fallbackAfter) - OVERLAP_S, 50)).reverse();
  return { ids, historyId: await inbox.reader.historyId(), calls: 2 };
}

/** Tells a person once a day that their email rules can't read Gmail (like n8n's error workflow). */
async function tellInboxProblem(env: Bindings, orgId: string, userId: string, message: string, now: Date) {
  await notify(env, {
    orgId,
    to: { userIds: [userId] },
    kind: "task_rule",
    title: "Your email rules can't read your Gmail",
    body: message,
    link: "/settings?page=you",
    dedupeKey: `trule_inbox:${userId}:${now.toISOString().slice(0, 10)}`,
  });
}

async function runEmailRules(env: Bindings, orgId: string, rules: LoadedRule[], now: Date, deps: EngineDeps): Promise<number> {
  const d = db(env.DB);
  const inboxes = schema.ruleInboxes;
  const hits = schema.taskRuleHits;
  const byOwner = new Map<string, LoadedRule[]>();
  for (const r of rules) byOwner.set(r.ownerUserId, [...(byOwner.get(r.ownerUserId) ?? []), r]);
  let budget = GMAIL_CALLS_PER_RUN;
  let added = 0;
  let dir: SenderDirectory | null = null;
  const ai = deps.ai ?? (env as { AI?: AiRunner }).AI;
  let aiLeft = rules.some((r) => r.conditions.aiAsk) ? TASK_RULE_AI_PER_DAY - (await aiReadsToday(env, orgId, now)) : 0;
  const ask: AskAi | undefined = ai
    ? async (_rule, f) => {
        if (aiLeft <= 0 || budget < 1) return "limit";
        aiLeft--;
        budget--;
        return askAi(ai, _rule.conditions.aiAsk!, aiEmail(f, _rule));
      }
    : undefined;
  const nowS = Math.floor(now.getTime() / 1000);
  // Whoever waited longest goes first, so a busy inbox can't starve the others.
  const state = new Map((await d.select().from(inboxes).where(eq(inboxes.orgId, orgId))).map((r) => [r.userId, r]));
  const owners = [...byOwner.keys()].sort((a, b) => (state.get(a)?.lastRunAt ?? "").localeCompare(state.get(b)?.lastRunAt ?? ""));
  for (const userId of owners) {
    if (budget < 4) break;
    const mine = byOwner.get(userId)!;
    const save = (set: Partial<typeof inboxes.$inferInsert>) => d.insert(inboxes).values({ userId, orgId, ...set }).onConflictDoUpdate({ target: inboxes.userId, set });
    const fail = async (message: string) => {
      await save({ lastRunAt: now.toISOString(), lastError: message });
      await tellInboxProblem(env, orgId, userId, message, now);
    };
    let inbox: RuleInbox | null;
    try {
      inbox = await deps.inbox(env, orgId, userId);
    } catch (e) {
      await fail(e instanceof Error ? e.message.slice(0, 200) : "Inbox check failed");
      continue;
    }
    if (!inbox) {
      await fail("No Gmail connected. Connect it in Settings > You.");
      continue;
    }
    const oldest = Math.floor(Math.min(...mine.map((r) => Date.parse(r.createdAt))) / 1000);
    const saved = state.get(userId);
    try {
      const found = await newMessageIds(inbox, { historyId: saved?.historyId ?? null, cursor: saved?.cursor ?? null }, Math.max(oldest, nowS - FIRST_LOOKBACK_S));
      budget -= found.calls;
      const done = new Set<string>();
      if (found.ids.length) {
        const ruleIds = mine.map((r) => r.id);
        for (let i = 0; i < found.ids.length; i += 80) {
          const keys = found.ids.slice(i, i + 80).map((id) => `gm:${id}`);
          const rows = await d.select({ key: hits.key }).from(hits).where(and(inArray(hits.ruleId, ruleIds), inArray(hits.key, keys)));
          // An email is done once every rule has a hit for it (a task, or recorded as looked at).
          const count = new Map<string, number>();
          for (const r of rows) count.set(r.key, (count.get(r.key) ?? 0) + 1);
          for (const [k, n] of count) if (n >= ruleIds.length) done.add(k.slice(3));
        }
      }
      const todo = found.ids.filter((id) => !done.has(id));
      let capped = false;
      let n = 0;
      for (const id of todo) {
        if (n >= MESSAGES_PER_INBOX || budget < 2) {
          capped = true;
          break;
        }
        n++;
        budget--;
        const h = await inbox.reader.headers(id);
        // Mail the person sent themselves never counts (no loops from their own messages).
        if (h.fromEmail && h.fromEmail === inbox.email.toLowerCase()) {
          await d.insert(hits).values(mine.map((r) => ({ ruleId: r.id, key: `gm:${id}`, acted: false, outcome: "no_match" }))).onConflictDoNothing();
          continue;
        }
        dir ??= await senderDirectory(env, orgId);
        const verdicts = await matchEmail(
          mine,
          h,
          dir,
          () => {
            budget--;
            return inbox.reader.body(id);
          },
          ask,
        );
        // In the person's order, only the first rule that matches adds a task (Sieve's "stop").
        for (const v of verdicts) {
          const key = `gm:${id}`;
          if (v.outcome !== "match") {
            await recordHit(env, v.rule.id, key, v.outcome, !!v.usedAi);
            if (v.outcome === "ai_limit")
              await notify(env, {
                orgId,
                to: { userIds: [userId] },
                kind: "task_rule",
                title: "AI has read today's limit of emails for task rules",
                body: `Rules that let AI decide skip email until tomorrow. Up to ${TASK_RULE_AI_PER_DAY} emails a day across the team.`,
                link: "/tasks/rules",
                dedupeKey: `trule_ai_limit:${userId}:${now.toISOString().slice(0, 10)}`,
              });
            continue;
          }
          const threadKey = v.rule.conditions.oncePerConversation && h.threadId ? `th:${h.threadId}` : null;
          if (threadKey && (await d.select({ k: hits.key }).from(hits).where(and(eq(hits.ruleId, v.rule.id), eq(hits.key, threadKey))).get())) {
            await recordHit(env, v.rule.id, key, "same_conversation", !!v.usedAi);
            continue;
          }
          const taskId = await addTask(env, orgId, v.rule, {
            key,
            title: emailTaskTitle(v.rule, v.facts),
            scribeId: v.facts.sender?.type === "scribe" ? v.facts.sender.id : null,
            providerId: v.facts.sender?.type === "provider" ? v.facts.sender.id : null,
            shiftId: null,
            gmailMessageId: id,
            threadKey,
            written: v.written,
          }, now);
          if (taskId) added++;
        }
      }
      // When capped, keep the old history id: the next run reads the same changes and skips what's done.
      await save({
        cursor: capped ? saved?.cursor ?? nowS : nowS,
        historyId: capped ? saved?.historyId ?? found.historyId : found.historyId,
        lastRunAt: now.toISOString(),
        lastError: null,
        ...(inbox.source === "shared" ? { email: inbox.email } : {}),
      });
    } catch (e) {
      const msg = e instanceof GoogleNotConnectedError ? e.message : `Couldn't read your Gmail: ${e instanceof Error ? e.message.slice(0, 120) : "unknown error"}`;
      console.error("task rules: inbox failed", userId, e instanceof Error ? e.message : e);
      await fail(msg);
    }
  }
  return added;
}

/** Runs every enabled Task rule in the org. Returns the number of Tasks added. */
export async function runTaskRules(env: Bindings, orgId: string, now = new Date(), deps: EngineDeps = DEFAULT_DEPS): Promise<number> {
  const rules = await loadRules(env, orgId);
  if (!rules.length) return 0;
  const email = rules.filter((r) => isEmailTrigger(r.trigger));
  const chat = rules.filter((r) => isChatTrigger(r.trigger));
  const events = rules.filter((r) => !isMessageTrigger(r.trigger));
  let added = 0;
  if (events.length) added += await runEventRules(env, orgId, events, now);
  if (chat.length) added += await runChatRules(env, orgId, chat, now, deps);
  if (email.length) {
    added += await runEmailRules(env, orgId, email, now, deps);
    // Email look-ups that added nothing only matter while Gmail could hand them back: keep two weeks.
    const h = schema.taskRuleHits;
    await db(env.DB)
      .delete(h)
      .where(and(inArray(h.ruleId, email.map((r) => r.id).slice(0, 80)), eq(h.acted, false), like(h.key, "gm:%"), lt(h.createdAt, new Date(now.getTime() - 14 * 86_400_000).toISOString())));
  }
  return added;
}
