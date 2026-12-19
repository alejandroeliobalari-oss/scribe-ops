/**
 * Chat rules (docs/adr/0038): direct messages to a manager, and chat messages that @mention them,
 * are read like email (Ale, 2026-12-18). Messages between scribes are never read, and other channel
 * messages are left alone. A person's messages in a row in one chat are read together and make at
 * most one task. Chat text is already in Roster and was checked for patient information when posted;
 * AI still gets it masked, and only what AI writes is kept on the task.
 */
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, like, ne } from "drizzle-orm";
import { TASK_RULE_AI_PER_DAY, isOutsideLogin, fillTaskTitle, type EmailFacts } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import type { AiRunner } from "../assistant/extract";
import { askAi, type AiTask } from "./ai";
import { addTask, aiEmail, aiReadsToday, matchMessage, recordHit, type AskAi, type EngineDeps, type LoadedRule } from "./engine";

/** At most this many chat messages per person per run; the rest wait 5 minutes. */
const MESSAGES_PER_PERSON = 30;
/** AI reads at most this many chat batches per run, across the org. */
const AI_PER_RUN = 10;
/** Messages from one person in one chat this close together are one batch. */
const BURST_MS = 30 * 60_000;
/** A new batch from the same person in the same chat within this time is the same conversation. */
const CONVERSATION_MS = 2 * 3_600_000;

const m = schema.chatMessages;
const ch = schema.chatChannels;

/** "ok", "thanks", an emoji: nothing to act on, so AI never sees it. */
export function isTrivial(body: string): boolean {
  const t = body.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").replace(/\s+/g, " ").trim();
  if (!t) return true;
  return /^(ok|okay|k|kk|thanks|thank you|thank u|thx|ty|got it|sounds good|yes|yep|yeah|no|nope|cool|great|perfect|awesome|will do|np|no problem|you too|lol|haha)( (so much|again|you))?$/.test(t);
}

interface ChatRow {
  id: string;
  channelId: string;
  channelKind: string;
  channelName: string;
  authorUserId: string;
  authorName: string;
  body: string;
  createdAt: string;
}

/** Direct messages to this person, and messages that @mention them, newer than `since`. */
export async function messagesFor(env: Bindings, orgId: string, userId: string, since: string): Promise<ChatRow[]> {
  const d = db(env.DB);
  const cols = { id: m.id, channelId: m.channelId, channelKind: ch.kind, channelName: ch.name, authorUserId: m.authorUserId, authorName: m.authorName, body: m.body, createdAt: m.createdAt };
  const live = and(eq(m.orgId, orgId), gt(m.createdAt, since), isNull(m.removedAt), isNotNull(m.body), isNotNull(m.authorUserId), ne(m.authorUserId, userId));
  const [direct, mentioned] = await Promise.all([
    d
      .select(cols)
      .from(m)
      .innerJoin(ch, eq(ch.id, m.channelId))
      .innerJoin(schema.chatMembers, and(eq(schema.chatMembers.channelId, m.channelId), eq(schema.chatMembers.userId, userId)))
      .where(and(live, eq(ch.kind, "direct")))
      .orderBy(asc(m.createdAt))
      .limit(MESSAGES_PER_PERSON),
    d
      .select(cols)
      .from(schema.mentions)
      .innerJoin(m, eq(m.id, schema.mentions.sourceId))
      .innerJoin(ch, eq(ch.id, m.channelId))
      .where(and(live, eq(schema.mentions.userId, userId), eq(schema.mentions.where, "chat"), ne(ch.kind, "direct")))
      .orderBy(asc(m.createdAt))
      .limit(MESSAGES_PER_PERSON),
  ]);
  const byId = new Map([...direct, ...mentioned].map((r) => [r.id, r as ChatRow]));
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, MESSAGES_PER_PERSON);
}

/** Splits messages into batches: one person's messages in a row in one chat. */
export function batches<T extends { channelId: string; authorUserId: string; createdAt: string }>(rows: T[]): T[][] {
  const out: T[][] = [];
  const open = new Map<string, T[]>();
  for (const r of rows) {
    const k = `${r.channelId}:${r.authorUserId}`;
    const cur = open.get(k);
    const last = cur?.[cur.length - 1];
    if (cur && last && Date.parse(r.createdAt) - Date.parse(last.createdAt) <= BURST_MS) cur.push(r);
    else {
      const fresh = [r];
      open.set(k, fresh);
      out.push(fresh);
    }
  }
  return out;
}

/** Who sent it, as rules see a sender: a scribe, else a manager ("leader"). Chat has no email address. */
export async function senders(env: Bindings, orgId: string, userIds: string[]): Promise<Map<string, { sender: EmailFacts["sender"]; email: string | null }>> {
  const d = db(env.DB);
  const out = new Map<string, { sender: EmailFacts["sender"]; email: string | null }>();
  if (!userIds.length) return out;
  const users = await d
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email, role: schema.users.role, scribeId: schema.scribes.id, scribeName: schema.scribes.name })
    .from(schema.users)
    .leftJoin(schema.scribes, eq(schema.scribes.userId, schema.users.id))
    .where(and(eq(schema.users.orgId, orgId), inArray(schema.users.id, userIds.slice(0, 90))));
  for (const u of users)
    out.set(u.id, {
      email: u.email,
      sender: u.scribeId ? { type: "scribe", id: u.scribeId, name: u.scribeName ?? u.name } : isOutsideLogin(u.role) ? null : { type: "leader", id: u.id, name: u.name },
    });
  return out;
}

export async function runChatRules(env: Bindings, orgId: string, rules: LoadedRule[], now: Date, deps: EngineDeps): Promise<number> {
  const d = db(env.DB);
  const inboxes = schema.ruleInboxes;
  const hits = schema.taskRuleHits;
  const byOwner = new Map<string, LoadedRule[]>();
  for (const r of rules) byOwner.set(r.ownerUserId, [...(byOwner.get(r.ownerUserId) ?? []), r]);
  const state = new Map((await d.select({ userId: inboxes.userId, chatCursor: inboxes.chatCursor }).from(inboxes).where(eq(inboxes.orgId, orgId))).map((r) => [r.userId, r.chatCursor]));
  const ai = deps.ai ?? (env as { AI?: AiRunner }).AI;
  let aiLeft = rules.some((r) => r.conditions.aiAsk) ? TASK_RULE_AI_PER_DAY - (await aiReadsToday(env, orgId, now, "cm")) : 0;
  let aiThisRun = AI_PER_RUN;
  let added = 0;
  for (const [userId, mine] of byOwner) {
    const oldest = mine.map((r) => r.createdAt).sort()[0]!;
    const cursor = state.get(userId);
    const since = cursor && cursor > oldest ? cursor : oldest;
    const rows = await messagesFor(env, orgId, userId, since);
    if (!rows.length) continue;
    const who = await senders(env, orgId, [...new Set(rows.map((r) => r.authorUserId))]);
    let last = since;
    let stopped = false;
    for (const batch of batches(rows)) {
      const first = batch[0]!;
      const text = batch.map((r) => r.body).join("\n");
      const key = `cm:${first.id}`;
      if (isTrivial(text)) {
        for (const r of mine) await recordHit(env, r.id, key, "no_match");
        last = batch[batch.length - 1]!.createdAt;
        continue;
      }
      const place = first.channelKind === "direct" ? "a direct message" : `#${first.channelName}, mentioning you`;
      const s = who.get(first.authorUserId);
      const facts: EmailFacts = { fromEmail: s?.email ?? null, fromName: first.authorName, sender: s?.sender ?? null, subject: "", body: text, automatic: false };
      let limited = false;
      const ask: AskAi | undefined = ai
        ? async (rule, f) => {
            if (aiLeft <= 0 || aiThisRun <= 0) {
              limited = aiThisRun <= 0 && aiLeft > 0;
              return "limit";
            }
            aiLeft--;
            aiThisRun--;
            return askAi(ai, rule.conditions.aiAsk!, { ...aiEmail(f, rule), subject: `Chat: ${place}` });
          }
        : undefined;
      const verdicts = await matchMessage(mine, facts, first.createdAt, async () => text, ask);
      // Out of this run's AI reads (not the day's): leave the rest for the next run.
      if (limited) {
        stopped = true;
        break;
      }
      for (const v of verdicts) {
        if (v.outcome !== "match") {
          await recordHit(env, v.rule.id, key, v.outcome, !!v.usedAi);
          if (v.outcome === "ai_limit")
            await notify(env, {
              orgId,
              to: { userIds: [userId] },
              kind: "task_rule",
              title: "AI has read today's limit of chat messages for task rules",
              body: `AI skips chat until tomorrow. Up to ${TASK_RULE_AI_PER_DAY} chat reads a day across the team.`,
              link: "/tasks/rules",
              dedupeKey: `trule_ai_limit_chat:${userId}:${now.toISOString().slice(0, 10)}`,
            });
          continue;
        }
        // One task per conversation: a new batch soon after the last task from the same person in the same chat adds nothing.
        const conv = `cv:${first.channelId}:${first.authorUserId}:`;
        if (
          v.rule.conditions.oncePerConversation &&
          (await d
            .select({ k: hits.key })
            .from(hits)
            .where(and(eq(hits.ruleId, v.rule.id), like(hits.key, `${conv}%`), gte(hits.createdAt, new Date(Date.parse(first.createdAt) - CONVERSATION_MS).toISOString())))
            .get())
        ) {
          await recordHit(env, v.rule.id, key, "same_conversation", !!v.usedAi);
          continue;
        }
        const written: AiTask | undefined = v.written;
        const title = fillTaskTitle(v.rule.task.title, { sender: first.authorName, subject: "", scribe: s?.sender?.type === "scribe" ? s.sender.name : "" });
        const id = await addTask(
          env,
          orgId,
          v.rule,
          {
            key,
            title,
            scribeId: s?.sender?.type === "scribe" ? s.sender.id : null,
            providerId: null,
            shiftId: null,
            gmailMessageId: null,
            chatMessageId: batch[batch.length - 1]!.id,
            threadKey: v.rule.conditions.oncePerConversation ? `${conv}${first.id}` : null,
            written,
          },
          now,
        );
        if (id) added++;
      }
      last = batch[batch.length - 1]!.createdAt;
    }
    if (last !== since || stopped)
      await d
        .insert(inboxes)
        .values({ userId, orgId, chatCursor: last })
        .onConflictDoUpdate({ target: inboxes.userId, set: { chatCursor: last } });
  }
  return added;
}
