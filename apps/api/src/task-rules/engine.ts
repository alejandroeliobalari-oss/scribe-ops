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
import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import {
  TaskRuleInput,
  emailMatches,
  eventMatches,
  fillTaskTitle,
  isEmailTrigger,
  needsBody,
  safeSubject,
  seesAllDivisions,
  senderMatches,
  type EmailFacts,
  type RuleTrigger,
  type TaskRule,
} from "@scribe-ops/shared";
import { db, newId, schema } from "../db/client";
import type { Bindings } from "../env";
import { emitLive } from "../live/hub";
import { notify } from "../notifications/notify";
import { findMatches, plan, type RuleMatch } from "../automation/rules";
import { addDays, dateIn } from "../assistant/util";
import { GoogleNotConnectedError } from "../google/token";
import type { MessageHeaders } from "../assistant/gmail";
import { openRuleInbox, type RuleInbox } from "./inbox";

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
}

export interface EngineDeps {
  inbox(env: Bindings, orgId: string, userId: string): Promise<RuleInbox | null>;
}
const DEFAULT_DEPS: EngineDeps = { inbox: openRuleInbox };

export async function loadRules(env: Bindings, orgId: string, where: { ruleId?: string } = {}): Promise<LoadedRule[]> {
  const t = schema.taskRules;
  const rows = await db(env.DB)
    .select({ r: t, role: schema.users.role })
    .from(t)
    .innerJoin(schema.users, eq(schema.users.id, t.ownerUserId))
    .where(and(eq(t.orgId, orgId), isNull(schema.users.removedAt), where.ruleId ? eq(t.id, where.ruleId) : eq(t.enabled, true)));
  const out: LoadedRule[] = [];
  for (const { r, role } of rows) {
    const parsed = TaskRuleInput.safeParse({ name: r.name, trigger: r.trigger, conditions: r.conditions, task: r.task, enabled: r.enabled });
    if (!parsed.success) continue;
    out.push({ ...parsed.data, id: r.id, ownerUserId: r.ownerUserId, ownerRole: role, primedAt: r.primedAt, createdAt: r.createdAt });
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
}

/** Records the hit first, so two overlapping runs never add the same task twice. */
async function addTask(env: Bindings, orgId: string, rule: LoadedRule, t: NewTask, now: Date): Promise<string | null> {
  const d = db(env.DB);
  const hit = await d.insert(schema.taskRuleHits).values({ ruleId: rule.id, key: t.key, acted: true }).onConflictDoNothing().returning({ key: schema.taskRuleHits.key });
  if (!hit[0]) return null;
  const id = newId("tsk");
  await d.insert(schema.tasks).values({
    id,
    orgId,
    title: t.title,
    details: rule.task.details ?? `Added by your rule “${rule.name}”.`,
    dueDate: rule.task.dueInDays === null ? null : addDays(dateIn(now), rule.task.dueInDays),
    source: "rule",
    ruleId: rule.id,
    createdBy: rule.ownerUserId,
    scribeId: t.scribeId,
    providerId: t.providerId,
    shiftId: t.shiftId,
    gmailMessageId: t.gmailMessageId,
  });
  await d.update(schema.taskRuleHits).set({ taskId: id }).where(and(eq(schema.taskRuleHits.ruleId, rule.id), eq(schema.taskRuleHits.key, t.key)));
  await emitLive(env, orgId, { entity: "task", id, op: "create" });
  if (rule.task.notify)
    await notify(env, { orgId, to: { userIds: [rule.ownerUserId] }, kind: "task_rule", title: t.title, body: `From your rule “${rule.name}”.`, link: `/tasks?task=${id}`, dedupeKey: `trule:${rule.id}:${t.key}` });
  return id;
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
      await d.insert(hits).values(p.record.slice(i, i + 20).map((m) => ({ ruleId: rule.id, key: m.key, acted: false }))).onConflictDoNothing();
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
  // Scribes win when an address is on both.
  for (const s of await d.select({ id: schema.scribes.id, name: schema.scribes.name, a: schema.scribes.personalEmail, b: schema.scribes.workEmail }).from(schema.scribes).where(eq(schema.scribes.orgId, orgId)))
    for (const e of [s.a, s.b]) if (e) map.set(e.toLowerCase(), { type: "scribe", id: s.id, name: s.name });
  return { lookup: (email) => (email ? map.get(email.toLowerCase()) ?? null : null) };
}

/** Matches one email against one person's rules. Fetches the body at most once, and only if a rule needs it. */
export async function matchEmail(
  rules: LoadedRule[],
  h: MessageHeaders,
  dir: SenderDirectory,
  body: () => Promise<string>,
): Promise<{ rule: LoadedRule; facts: EmailFacts }[]> {
  const facts: EmailFacts = { fromEmail: h.fromEmail, fromName: h.fromName, sender: dir.lookup(h.fromEmail), subject: h.subject };
  const out: { rule: LoadedRule; facts: EmailFacts }[] = [];
  for (const rule of rules) {
    if (h.receivedAt < rule.createdAt) continue;
    if (!senderMatches(rule.conditions, facts)) continue;
    if (needsBody(rule.conditions) && facts.body === undefined && !emailMatches(rule.conditions, facts)) facts.body = await body();
    if (emailMatches(rule.conditions, facts)) out.push({ rule, facts });
  }
  return out;
}

export function emailTaskTitle(rule: LoadedRule, f: EmailFacts): string {
  return fillTaskTitle(rule.task.title, { sender: f.sender?.name ?? f.fromName ?? f.fromEmail ?? "someone", subject: safeSubject(f.subject), scribe: f.sender?.type === "scribe" ? f.sender.name : "" });
}

async function runEmailRules(env: Bindings, orgId: string, rules: LoadedRule[], now: Date, deps: EngineDeps): Promise<number> {
  const d = db(env.DB);
  const inboxes = schema.ruleInboxes;
  const byOwner = new Map<string, LoadedRule[]>();
  for (const r of rules) byOwner.set(r.ownerUserId, [...(byOwner.get(r.ownerUserId) ?? []), r]);
  let budget = GMAIL_CALLS_PER_RUN;
  let added = 0;
  let dir: SenderDirectory | null = null;
  const nowS = Math.floor(now.getTime() / 1000);
  // Whoever waited longest goes first, so a busy inbox can't starve the others.
  const state = new Map((await d.select().from(inboxes).where(eq(inboxes.orgId, orgId))).map((r) => [r.userId, r]));
  const owners = [...byOwner.keys()].sort((a, b) => (state.get(a)?.lastRunAt ?? "").localeCompare(state.get(b)?.lastRunAt ?? ""));
  for (const userId of owners) {
    if (budget < 3) break;
    const mine = byOwner.get(userId)!;
    const save = (set: Partial<typeof inboxes.$inferInsert>) =>
      d.insert(inboxes).values({ userId, orgId, ...set }).onConflictDoUpdate({ target: inboxes.userId, set });
    let inbox: RuleInbox | null;
    try {
      inbox = await deps.inbox(env, orgId, userId);
    } catch (e) {
      await save({ lastRunAt: now.toISOString(), lastError: e instanceof Error ? e.message.slice(0, 200) : "Inbox check failed" });
      continue;
    }
    if (!inbox) {
      await save({ lastRunAt: now.toISOString(), lastError: "No inbox connected. Connect your Gmail in Settings > You." });
      continue;
    }
    const oldest = Math.floor(Math.min(...mine.map((r) => Date.parse(r.createdAt))) / 1000);
    const cursor = state.get(userId)?.cursor ?? Math.max(oldest, nowS - FIRST_LOOKBACK_S);
    try {
      budget--;
      // Gmail lists newest first; work oldest first so a capped run never skips older mail.
      const ids = (await inbox.reader.list(cursor - OVERLAP_S, 50)).reverse();
      const done = new Set<string>();
      if (ids.length) {
        const ruleIds = mine.map((r) => r.id);
        const keys = ids.map((id) => `gm:${id}`);
        const rows = await d.select({ ruleId: schema.taskRuleHits.ruleId, key: schema.taskRuleHits.key }).from(schema.taskRuleHits).where(and(inArray(schema.taskRuleHits.ruleId, ruleIds), inArray(schema.taskRuleHits.key, keys)));
        // An email is done once every rule has a hit for it (matched, or recorded as looked at).
        const count = new Map<string, number>();
        for (const r of rows) count.set(r.key, (count.get(r.key) ?? 0) + 1);
        for (const id of ids) if ((count.get(`gm:${id}`) ?? 0) >= ruleIds.length) done.add(id);
      }
      const todo = ids.filter((id) => !done.has(id));
      let lastSeenS = nowS;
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
        lastSeenS = Math.floor(Date.parse(h.receivedAt) / 1000);
        dir ??= await senderDirectory(env, orgId);
        const matched = await matchEmail(mine, h, dir, () => {
          budget--;
          return inbox.reader.body(id);
        });
        const hitRules = new Set(matched.map((m) => m.rule.id));
        for (const { rule, facts } of matched) {
          const taskId = await addTask(env, orgId, rule, {
            key: `gm:${id}`,
            title: emailTaskTitle(rule, facts),
            scribeId: facts.sender?.type === "scribe" ? facts.sender.id : null,
            providerId: facts.sender?.type === "provider" ? facts.sender.id : null,
            shiftId: null,
            gmailMessageId: id,
          }, now);
          if (taskId) added++;
        }
        // Remember the rest as looked at, so the overlap window doesn't read them again.
        const missed = mine.filter((r) => !hitRules.has(r.id));
        if (missed.length) await d.insert(schema.taskRuleHits).values(missed.map((r) => ({ ruleId: r.id, key: `gm:${id}`, acted: false }))).onConflictDoNothing();
      }
      await save({ cursor: capped ? lastSeenS : nowS, lastRunAt: now.toISOString(), lastError: null, ...(inbox.source === "shared" ? { email: inbox.email } : {}) });
    } catch (e) {
      const msg = e instanceof GoogleNotConnectedError ? e.message : `Couldn't read your inbox: ${e instanceof Error ? e.message.slice(0, 120) : "unknown error"}`;
      console.error("task rules: inbox failed", userId, e instanceof Error ? e.message : e);
      await save({ lastRunAt: now.toISOString(), lastError: msg });
    }
  }
  return added;
}

/** Runs every enabled Task rule in the org. Returns the number of Tasks added. */
export async function runTaskRules(env: Bindings, orgId: string, now = new Date(), deps: EngineDeps = DEFAULT_DEPS): Promise<number> {
  const rules = await loadRules(env, orgId);
  if (!rules.length) return 0;
  const email = rules.filter((r) => isEmailTrigger(r.trigger));
  const events = rules.filter((r) => !isEmailTrigger(r.trigger));
  let added = 0;
  if (events.length) added += await runEventRules(env, orgId, events, now);
  if (email.length) added += await runEmailRules(env, orgId, email, now, deps);
  return added;
}
