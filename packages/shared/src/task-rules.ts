/**
 * Task rules (docs/adr/0037): each manager's own "when this happens, add a task" rules.
 * A rule watches either email arriving in that person's inbox (from a scribe, a provider or an
 * address, with words in the subject or body) or a Roster event (a call-out, a time off request
 * and the rest of RULE_TRIGGERS), and adds a Task for its owner. Like team automation rules
 * (docs/adr/0022) they never change the schedule.
 *
 * The matching here is pure so the API, the rule tester and the tests share it.
 */
import { z } from "zod";
import { RULE_TRIGGERS, RULE_TRIGGER_LABELS, type RuleTrigger } from "./automation";
import { blocks, checkPatientInfo, patientSafe } from "./patient-info";

export const TASK_RULE_TRIGGERS = ["email_received", "chat_message", ...RULE_TRIGGERS] as const;
export const TaskRuleTrigger = z.enum(TASK_RULE_TRIGGERS);
export type TaskRuleTrigger = z.infer<typeof TaskRuleTrigger>;

export const TASK_RULE_TRIGGER_LABELS: Record<TaskRuleTrigger, string> = {
  email_received: "An email arrives",
  chat_message: "A chat message to me arrives",
  ...RULE_TRIGGER_LABELS,
};

export const isEmailTrigger = (t: TaskRuleTrigger): t is "email_received" => t === "email_received";
/** A direct message to the rule's owner, or a chat message that @mentions them (docs/adr/0038). */
export const isChatTrigger = (t: TaskRuleTrigger): t is "chat_message" => t === "chat_message";
/** Email and chat rules match a message's sender and words; the rest are Roster events. */
export const isMessageTrigger = (t: TaskRuleTrigger) => isEmailTrigger(t) || isChatTrigger(t);

/** Who an email must come from. */
export const EMAIL_FROM = ["anyone", "in_roster", "any_scribe", "any_provider", "scribes", "providers", "addresses"] as const;
export const EmailFrom = z.enum(EMAIL_FROM);
export type EmailFrom = z.infer<typeof EmailFrom>;

export const EMAIL_FROM_LABELS: Record<EmailFrom, string> = {
  anyone: "Anyone",
  any_scribe: "Any scribe",
  in_roster: "Any scribe, provider or leader",
  any_provider: "Any provider",
  scribes: "Specific scribes",
  providers: "Specific providers",
  addresses: "Specific email addresses",
};

const word = patientSafe(z.string().trim().min(1, "Words can't be empty.").max(60));
/** "sam@clinic.org", or "@clinic.org" for anyone at that domain. */
const address = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^([^\s@]+)?@[^\s@]+\.[^\s@]+$/, "Use a full address, or @domain.com for anyone at that domain.");

export const TaskRuleConditions = z.object({
  /** Email rules: who it's from. */
  from: EmailFrom.default("anyone"),
  /** Email from these scribes (from = scribes), or events about these scribes (any trigger). */
  scribeIds: z.array(z.string().min(1)).max(50).default([]),
  /** Email from these providers (from = providers), or events on their shifts. */
  providerIds: z.array(z.string().min(1)).max(50).default([]),
  addresses: z.array(address).max(20).default([]),
  subjectWords: z.array(word).max(10).default([]),
  bodyWords: z.array(word).max(10).default([]),
  /** "any": one of the words is enough; "all": every word must be there. */
  wordsMatch: z.enum(["any", "all"]).default("any"),
  /** Events on shifts at these sites only. */
  siteIds: z.array(z.string().min(1)).max(50).default([]),
  /** Email rules: never when the subject or body has one of these (like Sieve's "not", Zammad's "contains not"). */
  skipWords: z.array(word).max(10).default([]),
  /** Email rules: one task per Gmail conversation, so replies in the same thread add nothing. */
  oncePerConversation: z.boolean().default(true),
  /** Email rules: skip automatic mail (out-of-office replies, mailing lists, bulk mail), so no reply loops or floods. */
  skipAutomatic: z.boolean().default(true),
  /**
   * Email rules: "Let AI decide". In plain words, which emails should become tasks ("a scribe says they
   * can't make a shift"). After the sender and words match, AI reads the email (patient details masked,
   * never stored), says whether it fits, and writes the task's title, details and due date.
   */
  aiAsk: patientSafe(z.string().trim().max(300)).nullable().default(null).transform((s) => s || null),
});
export type TaskRuleConditions = z.infer<typeof TaskRuleConditions>;

export const TASK_TITLE_PLACEHOLDERS = ["{sender}", "{subject}", "{event}", "{scribe}"] as const;

export const TaskRuleTask = z.object({
  /** May use {sender}, {subject} (email) and {event}, {scribe} (events). */
  title: patientSafe(z.string().trim().min(1, "Give the task a title.").max(140)),
  details: patientSafe(z.string().trim().max(500)).nullable().default(null),
  /** Due this many days after the rule fires (0 = the same day); null = no due date. */
  dueInDays: z.number().int().min(0).max(30).nullable().default(null),
  /** Also send me a notification when the task is added. */
  notify: z.boolean().default(false),
  /** Senior roles only: give the task to this Chief Scribe or Senior Chief Scribe (user id). Null = it's mine. */
  assignTo: z.string().min(1).nullable().default(null),
});
export type TaskRuleTask = z.infer<typeof TaskRuleTask>;

export const TaskRuleInput = z
  .object({
    name: patientSafe(z.string().trim().min(1, "Name the rule.").max(80)),
    trigger: TaskRuleTrigger,
    conditions: TaskRuleConditions.default(TaskRuleConditions.parse({})),
    task: TaskRuleTask,
    enabled: z.boolean().default(true),
  })
  .superRefine((r, ctx) => {
    const c = r.conditions;
    if (isMessageTrigger(r.trigger)) {
      if (c.from === "scribes" && !c.scribeIds.length) ctx.addIssue({ code: "custom", message: "Choose at least 1 scribe.", path: ["conditions", "scribeIds"] });
      if (c.from === "providers" && !c.providerIds.length) ctx.addIssue({ code: "custom", message: "Choose at least 1 provider.", path: ["conditions", "providerIds"] });
      if (c.from === "addresses" && !c.addresses.length) ctx.addIssue({ code: "custom", message: "Add at least 1 email address.", path: ["conditions", "addresses"] });
      // "Any email from anyone" would turn the whole inbox into tasks.
      if (isEmailTrigger(r.trigger) && c.from === "anyone" && !c.subjectWords.length && !c.bodyWords.length && !c.aiAsk)
        ctx.addIssue({ code: "custom", message: "Choose who it's from, or add words to look for, so not every email becomes a task.", path: ["conditions", "from"] });
    }
  });
export type TaskRuleInput = z.input<typeof TaskRuleInput>;
export type TaskRule = z.output<typeof TaskRuleInput>;

/**
 * At most this many tasks from one rule in an hour (a flood cap, like Home Assistant's run limits).
 * Past it, matches are recorded as skipped and the owner is told once that hour.
 */
export const TASK_RULE_HOURLY_CAP = 20;

/** AI reads at most this many emails a day for all of an org's rules (Workers AI free allowance). */
export const TASK_RULE_AI_PER_DAY = 100;

/** What a rule did with one email or event, for its recent activity (like n8n's executions list). */
export const TASK_RULE_OUTCOMES = ["task", "no_match", "baseline", "capped", "same_conversation", "earlier_rule", "automatic", "ai_no", "ai_limit", "ai_error"] as const;
export type TaskRuleOutcome = (typeof TASK_RULE_OUTCOMES)[number];
export const TASK_RULE_OUTCOME_LABELS: Record<TaskRuleOutcome, string> = {
  task: "Added a task",
  no_match: "Didn't match",
  baseline: "Already there when the rule started",
  capped: "Skipped: over 20 tasks this hour",
  same_conversation: "Skipped: same conversation as an earlier task",
  earlier_rule: "Skipped: an earlier rule already added a task",
  automatic: "Skipped: automatic email",
  ai_no: "AI said it isn't about this",
  ai_limit: "Skipped: AI's daily limit was reached",
  ai_error: "Skipped: AI couldn't be reached",
};

export interface TaskRuleActivity {
  at: string;
  outcome: TaskRuleOutcome;
  taskId: string | null;
  taskTitle: string | null;
  taskStatus: "open" | "done" | "dismissed" | null;
}

export interface TaskRuleView extends TaskRule {
  id: string;
  /** "ai_watch": the rule behind the "AI watches my inbox" switch. */
  kind: "rule" | "ai_watch" | "ai_watch_chat";
  /** Rules run in this order; for one email, only the first that matches adds a task. */
  position: number;
  assignToName: string | null;
  /** "When an email from Sam Rivera arrives with “sick” in the subject, add a task." */
  sentence: string;
  fired: number;
  lastFiredAt: string | null;
  createdAt: string;
}

/** The inbox a person's email rules read. */
export interface TaskRuleInboxView {
  /** "own": their own Gmail, connected on the Task rules page. "shared": the Gmail connected in Settings > Email, which they connected. */
  source: "own" | "shared" | null;
  email: string | null;
  lastCheckedAt: string | null;
  error: string | null;
}

/** What the rule tester found: matches it would have acted on, with nothing created. */
export interface TaskRuleTestResult {
  checked: number;
  matches: { key: string; title: string; when: string | null }[];
  /** Why nothing could be checked, e.g. no inbox connected. */
  note: string | null;
}

// ---- matching ---------------------------------------------------------------

/** One email, as the engine sees it. body is only filled when a rule needs it. */
export interface EmailFacts {
  fromEmail: string | null;
  fromName: string | null;
  /** Who sent it, when Roster knows them. "leader": a manager on the Roster team. */
  sender: { type: "scribe" | "provider" | "leader"; id: string; name: string } | null;
  subject: string;
  body?: string;
  /** Sent by a machine: Auto-Submitted, Precedence bulk/list/junk, List-Id or an auto-reply header. */
  automatic?: boolean;
}

/**
 * Whether headers mark an email as sent by a machine (RFC 3834 Auto-Submitted, Precedence,
 * List-Id, X-Autoreply). Rules skip these by default, so two auto-replies can't loop into tasks.
 */
export function isAutomaticEmail(h: { autoSubmitted?: string | null; precedence?: string | null; listId?: string | null; autoReply?: string | null }): boolean {
  const auto = h.autoSubmitted?.trim().toLowerCase();
  if (auto && auto !== "no") return true;
  if (/^(bulk|list|junk|auto_reply)$/i.test(h.precedence?.trim() ?? "")) return true;
  return !!h.listId?.trim() || !!h.autoReply?.trim();
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");

/** Case-insensitive "contains". No words = matches. */
export function wordsMatch(text: string, words: readonly string[], mode: "any" | "all"): boolean {
  if (!words.length) return true;
  const t = norm(text);
  const hit = (w: string) => t.includes(norm(w.trim()));
  return mode === "all" ? words.every(hit) : words.some(hit);
}

export function addressMatches(email: string | null, addresses: readonly string[]): boolean {
  if (!email) return false;
  const e = email.toLowerCase();
  return addresses.some((a) => (a.startsWith("@") ? e.endsWith(a) : e === a));
}

/** Whether the sender part of an email rule matches. Cheap: headers only. */
/** From leadership: a manager on the Roster team, or an address the person listed as leadership. */
export function isLeader(c: TaskRuleConditions, f: EmailFacts): boolean {
  return f.sender?.type === "leader" || (c.from === "in_roster" && f.sender === null && addressMatches(f.fromEmail, c.addresses));
}

export function senderMatches(c: TaskRuleConditions, f: EmailFacts): boolean {
  switch (c.from) {
    case "anyone":
      return true;
    case "in_roster":
      // Scribes, providers and Roster managers, plus any leadership addresses the person added.
      return !!f.sender || addressMatches(f.fromEmail, c.addresses);
    case "any_scribe":
      return f.sender?.type === "scribe";
    case "any_provider":
      return f.sender?.type === "provider";
    case "scribes":
      return f.sender?.type === "scribe" && c.scribeIds.includes(f.sender.id);
    case "providers":
      return f.sender?.type === "provider" && c.providerIds.includes(f.sender.id);
    case "addresses":
      return addressMatches(f.fromEmail, c.addresses);
  }
}

/** True when deciding needs the body: words to find or to skip in it. Asked only after the sender matched. */
export const needsBody = (c: TaskRuleConditions, f: EmailFacts) => f.body === undefined && (c.bodyWords.length > 0 || c.skipWords.length > 0 || !!c.aiAsk);

/** Why an email didn't become a task, before word matching: automatic mail is its own outcome. */
export function blockedAsAutomatic(c: TaskRuleConditions, f: EmailFacts): boolean {
  return c.skipAutomatic && !!f.automatic;
}

/**
 * Whether an email matches. With wordsMatch "any", a word in the subject OR the body is enough
 * when both lists are set; with "all", each list must match in full.
 */
export function emailMatches(c: TaskRuleConditions, f: EmailFacts): boolean {
  if (blockedAsAutomatic(c, f) || !senderMatches(c, f)) return false;
  if (c.skipWords.length && c.skipWords.some((w) => wordsMatch(`${f.subject}\n${f.body ?? ""}`, [w], "any"))) return false;
  const hasSubject = c.subjectWords.length > 0;
  const hasBody = c.bodyWords.length > 0;
  if (!hasSubject && !hasBody) return true;
  const subjectOk = hasSubject && wordsMatch(f.subject, c.subjectWords, c.wordsMatch);
  const bodyOk = hasBody && f.body !== undefined && wordsMatch(f.body, c.bodyWords, c.wordsMatch);
  if (c.wordsMatch === "any") return subjectOk || bodyOk;
  return (!hasSubject || subjectOk) && (!hasBody || bodyOk);
}

/** Whether an event's facts pass the rule's filters (scribes, providers, sites). Empty filter = any. */
export function eventMatches(c: TaskRuleConditions, e: { scribeId: string | null; providerId: string | null; siteId: string | null }): boolean {
  if (c.scribeIds.length && !(e.scribeId && c.scribeIds.includes(e.scribeId))) return false;
  if (c.providerIds.length && !(e.providerId && c.providerIds.includes(e.providerId))) return false;
  if (c.siteIds.length && !(e.siteId && c.siteIds.includes(e.siteId))) return false;
  return true;
}

/** A subject safe to copy into a Task: empty when it holds patient information (docs/adr/0004). */
export function safeSubject(subject: string): string {
  const s = subject.replace(/\s+/g, " ").trim().slice(0, 100);
  return blocks(checkPatientInfo(s)) ? "" : s;
}

/** Fills {sender}, {subject}, {event} and {scribe}; tidies what an empty value leaves behind. */
export function fillTaskTitle(template: string, vars: { sender?: string; subject?: string; event?: string; scribe?: string }): string {
  const out = template
    .replace(/\{sender\}/g, vars.sender ?? "")
    .replace(/\{subject\}/g, vars.subject ?? "")
    .replace(/\{event\}/g, vars.event ?? "")
    .replace(/\{scribe\}/g, vars.scribe ?? "")
    .replace(/\s+/g, " ")
    .replace(/\s*[:\-–]\s*$/, "")
    .replace(/^\s*[:\-–]\s*/, "")
    .trim();
  return (out || vars.event || (vars.sender ? `Email from ${vars.sender}` : "Task from a rule")).slice(0, 140);
}

export function defaultTaskTitle(trigger: TaskRuleTrigger): string {
  return isEmailTrigger(trigger) ? "Email from {sender}: {subject}" : isChatTrigger(trigger) ? "Chat from {sender}" : "Follow up: {event}";
}

const quoteList = (words: readonly string[], mode: "any" | "all") =>
  words.map((w) => `“${w}”`).join(mode === "all" ? " and " : " or ");

const nameList = (names: string[]) => (names.length <= 2 ? names.join(" or ") : `${names.slice(0, 2).join(", ")} or ${names.length - 2} more`);

/** One sentence that says what a rule does. `names` maps scribe, provider and site ids to names. */
export function taskRuleSentence(r: Pick<TaskRule, "trigger" | "conditions" | "task">, names: (id: string) => string | undefined = () => undefined): string {
  const c = r.conditions;
  const named = (ids: string[], noun: string) => {
    const n = ids.map((id) => names(id)).filter((x): x is string => !!x);
    return n.length ? nameList(n) : `${ids.length} ${noun}${ids.length === 1 ? "" : "s"}`;
  };
  const forWho = r.task.assignTo ? ` for ${names(r.task.assignTo) ?? "a chief"}` : "";
  const due = r.task.dueInDays === null ? "" : r.task.dueInDays === 0 ? " due the same day" : ` due in ${r.task.dueInDays} day${r.task.dueInDays === 1 ? "" : "s"}`;
  const then = `add a task${forWho}${due}${r.task.notify ? " and notify me" : ""}`;
  if (isMessageTrigger(r.trigger)) {
    const chat = isChatTrigger(r.trigger);
    const what = chat ? "a chat message to me" : "an email";
    const from =
      c.from === "anyone" ? what
      : c.from === "any_scribe" ? `${what} from a scribe`
      : c.from === "in_roster" ? `${what} from a scribe, provider or leader`
      : c.from === "any_provider" ? `${what} from a provider`
      : c.from === "scribes" ? `${what} from ${named(c.scribeIds, "scribe")}`
      : c.from === "providers" ? `${what} from ${named(c.providerIds, "provider")}`
      : `${what} from ${nameList(c.addresses)}`;
    const parts: string[] = [];
    if (c.subjectWords.length && !chat) parts.push(`${quoteList(c.subjectWords, c.wordsMatch)} in the subject`);
    if (c.bodyWords.length) parts.push(`${quoteList(c.bodyWords, c.wordsMatch)}${chat ? "" : " in the body"}`);
    const words = parts.length ? ` with ${parts.join(c.wordsMatch === "all" ? " and " : " or ")}` : "";
    const unless = c.skipWords.length ? `, unless it has ${quoteList(c.skipWords, "any")}` : "";
    const ai = c.aiAsk ? ` and AI says it's about “${c.aiAsk}”` : "";
    return `When ${from} arrives${words}${ai}${unless}, ${c.aiAsk ? then.replace("add a task", "have AI write a task") : then}.`;
  }
  const when = RULE_TRIGGER_LABELS[r.trigger as RuleTrigger].replace(/^A /, "a ").replace(/^Two /, "two ");
  const filters: string[] = [];
  if (c.scribeIds.length) filters.push(`for ${named(c.scribeIds, "scribe")}`);
  if (c.providerIds.length) filters.push(`on ${named(c.providerIds, "provider")}'s shifts`);
  if (c.siteIds.length) filters.push(`at ${named(c.siteIds, "site")}`);
  return `When ${when}${filters.length ? ` (${filters.join(", ")})` : ""}, ${then}.`;
}

/** Ready-made task rules, filled into the editor in one tap. */
/** What "AI watches my inbox" asks AI to look for. */
export const AI_WATCH_ASK =
  "anything the manager needs to act on (a request, a question, a call-out, running late, time off, a schedule or site change, a problem), any email from leadership, and general announcements worth reading";

/**
 * The one rule behind the "AI watches my inbox" switch (task_rules.kind "ai_watch"), run after the
 * person's own rules. Email from leadership always becomes a task; announcements become FYI tasks.
 * `leaders`: extra leadership addresses or @domains, beyond the managers on the Roster team.
 */
export function aiWatchRule(leaders: string[] = []): TaskRuleInput {
  return {
    name: "AI watches my inbox",
    trigger: "email_received",
    // Announcements often come through lists, so automatic mail isn't skipped here: only known senders get this far.
    conditions: { from: "in_roster", addresses: leaders, aiAsk: AI_WATCH_ASK, oncePerConversation: true, skipAutomatic: false },
    task: { title: "Follow up with {sender}", dueInDays: 1, notify: false },
  };
}

/** What AI looks for in chat for "AI watches my inbox and chat". */
export const AI_WATCH_CHAT_ASK =
  "a message that asks this manager to do something, answer a question, approve or fix something, or tells them about a problem, a call-out, running late, time off or a schedule change";

/** The rule behind the switch's Chat box (task_rules.kind "ai_watch_chat"): direct messages and @mentions, from anyone. */
export function aiWatchChatRule(): TaskRuleInput {
  return {
    name: "AI watches my chat",
    trigger: "chat_message",
    conditions: { from: "anyone", aiAsk: AI_WATCH_CHAT_ASK, oncePerConversation: true, skipAutomatic: false },
    task: { title: "Reply to {sender}", dueInDays: 1, notify: false },
  };
}

export const TASK_RULE_STARTERS: { id: string; title: string; input: TaskRuleInput }[] = [
  {
    id: "ai_scribe_needs",
    title: "AI spots scribe emails that need you",
    input: {
      name: "Scribe needs something",
      trigger: "email_received",
      conditions: { from: "any_scribe", aiAsk: "a scribe asks for something or can't make a shift" },
      task: { title: "Reply to {sender}", dueInDays: 1, notify: true },
    },
  },
  {
    id: "scribe_sick",
    title: "A scribe emails about being sick",
    input: {
      name: "Scribe out sick",
      trigger: "email_received",
      conditions: { from: "any_scribe", subjectWords: ["sick", "call out", "calling out", "can't make it"], bodyWords: ["sick", "call out", "calling out", "can't make it"], wordsMatch: "any" },
      task: { title: "Find cover: {sender} emailed “{subject}”", dueInDays: 0, notify: true },
    },
  },
  {
    id: "provider_schedule",
    title: "A provider emails about their schedule",
    input: {
      name: "Provider schedule change",
      trigger: "email_received",
      conditions: { from: "any_provider", subjectWords: ["schedule", "vacation", "out of office", "clinic closed"], wordsMatch: "any" },
      task: { title: "Check schedule: {sender} emailed “{subject}”", dueInDays: 1 },
    },
  },
  {
    id: "call_out",
    title: "A scribe calls out",
    input: { name: "Call-out follow-up", trigger: "call_out", task: { title: "Cover the call-out: {event}", dueInDays: 0, notify: true } },
  },
  {
    id: "time_off",
    title: "A scribe asks for time off",
    input: { name: "Time off request", trigger: "time_off_requested", task: { title: "Review: {event}", dueInDays: 2 } },
  },
];
