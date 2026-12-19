/**
 * AI, automation and manager messaging (round two, workstream 7, docs/adr/0031).
 *
 * - Today page for chiefs (MET1): what needs a manager today, in one place.
 * - Stale request nudges (AI1): requests waiting over 48 hours remind their owner, then senior roles.
 * - Ask Roster (AI2): read-only questions answered from computed queries; the AI only words the answer.
 * - Unusual-pattern alerts (AI4): call-out rate or lateness jumps by Site or Scribe.
 * - Explain this shift (AI6): a Shift's history from the Activity Log.
 * - Mention a manager (COM5): @Name in Shift Comments, Tasks and Chat.
 *
 * Everything here is pure so the API and the web app share one set of rules.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";

// ---------------------------------------------------------------------------
// Stale request nudges (AI1)

/** Hours a request may wait before its owner is reminded. */
export const STALE_AFTER_HOURS = 48;
/** Hours after which senior roles are told too (48 hours after the owner's reminder). */
export const STALE_ESCALATE_HOURS = 96;

export const STALE_KINDS = ["pickup", "drop", "swap", "call_out", "time_card", "overtime", "scribe_change", "task"] as const;
export type StaleKind = (typeof STALE_KINDS)[number];

export const STALE_KIND_LABELS: Record<StaleKind, string> = {
  pickup: "Pickup request",
  drop: "Drop request",
  swap: "Shift swap",
  call_out: "Call-out",
  time_card: "Time card correction",
  overtime: "Overtime approval",
  scribe_change: "Scribe change request",
  task: "Task",
};

/** 0 = not stale yet, 1 = remind the owner, 2 = tell senior roles too. */
export function staleStage(createdAt: string, now: Date): 0 | 1 | 2 {
  const hours = (now.getTime() - Date.parse(createdAt)) / 3_600_000;
  if (!(hours >= STALE_AFTER_HOURS)) return 0;
  return hours >= STALE_ESCALATE_HOURS ? 2 : 1;
}

/** "2 days", "3 days", "26 hours". */
export function waitedFor(createdAt: string, now: Date): string {
  const hours = Math.max(0, Math.floor((now.getTime() - Date.parse(createdAt)) / 3_600_000));
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  return `${days} days`;
}

export interface StaleItem {
  /** "pickup:srq_1": stable per request. */
  key: string;
  kind: StaleKind;
  id: string;
  title: string;
  link: string;
  createdAt: string;
  /** "3 days". */
  waited: string;
  stage: 1 | 2;
}

// ---------------------------------------------------------------------------
// Today page (MET1)

export const START_PAGES = ["calendar", "today"] as const;
/**
 * The page Roster opens on: any admin nav item id (EVE10, docs/adr/0043), e.g. "today",
 * "calendar", "coverage" or "tasks". The web app ignores ids the person can't open.
 */
export const StartPage = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, "Pick a page from the menu.");
export type StartPage = z.infer<typeof StartPage>;

export interface TodayRow {
  id: string;
  title: string;
  detail: string | null;
  link: string | null;
}

export interface TodayApproval {
  key: "pickups" | "drops" | "swaps" | "call_outs" | "time_cards" | "overtime" | "scribe_changes" | "review";
  label: string;
  count: number;
  link: string;
}

export interface UnusualAlertView {
  id: string;
  kind: UnusualKind;
  scope: UnusualScope;
  subjectName: string;
  /** "Call-outs at Northside Clinic: 5 in the last 4 weeks (1 in 6 shifts), usually 1 in 25." */
  sentence: string;
  link: string;
  createdAt: string;
}

export interface MentionView {
  id: string;
  byName: string;
  where: "shift_comment" | "task" | "chat";
  excerpt: string;
  link: string;
  createdAt: string;
}

export interface TodayView {
  date: string;
  /** "Wednesday, December 17". */
  dateLabel: string;
  startPage: StartPage;
  /** The Divisions this manager looks after, for the chip row (TDY8). Empty when they have one or none. */
  divisions: { id: string; name: string }[];
  /** The Division Today is narrowed to (?division=), or null for all of them. */
  division: string | null;
  callOuts: TodayRow[];
  notClockedIn: TodayRow[];
  openSoon: TodayRow[];
  approvals: TodayApproval[];
  stale: StaleItem[];
  dayNotes: TodayRow[];
  unusual: UnusualAlertView[];
  mentions: MentionView[];
}

// ---------------------------------------------------------------------------
// Unusual-pattern alerts (AI4)

export const UNUSUAL_KINDS = ["call_outs", "lateness"] as const;
export type UnusualKind = (typeof UNUSUAL_KINDS)[number];
export const UNUSUAL_SCOPES = ["site", "scribe"] as const;
export type UnusualScope = (typeof UNUSUAL_SCOPES)[number];

/** The recent window and the baseline it is compared with, in days. */
export const UNUSUAL_RECENT_DAYS = 28;
export const UNUSUAL_BASELINE_DAYS = 84;

export interface RateInput {
  subjectId: string;
  subjectName: string;
  recentEvents: number;
  recentShifts: number;
  baselineEvents: number;
  baselineShifts: number;
}

export interface RateJump extends RateInput {
  recentRate: number;
  baselineRate: number;
}

/**
 * A jump is worth a manager's look when there were enough shifts to mean something, at least
 * 3 events, the rate at least doubled, and it rose by at least 10 points (1 in 10 shifts).
 * A subject with no baseline shifts (new) is skipped: there's nothing to compare with.
 */
export function detectJumps(rows: RateInput[], opts: { minShifts?: number; minEvents?: number } = {}): RateJump[] {
  const minShifts = opts.minShifts ?? 6;
  const minEvents = opts.minEvents ?? 3;
  const out: RateJump[] = [];
  for (const r of rows) {
    if (r.recentShifts < minShifts || r.baselineShifts < minShifts || r.recentEvents < minEvents) continue;
    const recentRate = Math.min(1, r.recentEvents / r.recentShifts);
    const baselineRate = Math.min(1, r.baselineEvents / r.baselineShifts);
    if (recentRate < baselineRate * 2 || recentRate - baselineRate < 0.1) continue;
    out.push({ ...r, recentRate, baselineRate });
  }
  return out.sort((a, b) => b.recentRate - b.baselineRate - (a.recentRate - a.baselineRate));
}

/** "1 in 6 shifts". */
export function oneIn(rate: number): string {
  if (rate <= 0) return "none";
  const n = Math.max(1, Math.round(1 / rate));
  return `1 in ${n} shift${n === 1 ? "" : "s"}`;
}

export function unusualSentence(kind: UnusualKind, scope: UnusualScope, j: Pick<RateJump, "subjectName" | "recentEvents" | "recentRate" | "baselineRate">): string {
  const what = kind === "call_outs" ? "Call-outs" : "Late arrivals";
  const where = scope === "site" ? `at ${j.subjectName}` : `by ${j.subjectName}`;
  return `${what} ${where}: ${j.recentEvents} in the last 4 weeks (${oneIn(j.recentRate)}), usually ${oneIn(j.baselineRate)}.`;
}

// ---------------------------------------------------------------------------
// Mention a manager (COM5)

export interface Mentionable {
  userId: string;
  name: string;
  /** Their manager role, e.g. for the Tasks "For" list. */
  role?: string;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "");

/**
 * The managers @mentioned in a text. "@Dana Lee" matches the full name; "@Dana" matches
 * when only one manager has that first name. Longest names win, so "@Dana Lee" never
 * also mentions a "Dana".
 */
export function findMentions(text: string, people: Mentionable[]): Mentionable[] {
  if (!text.includes("@")) return [];
  const lower = norm(text);
  const found = new Map<string, Mentionable>();
  const firstNames = new Map<string, Mentionable[]>();
  for (const p of people) {
    const first = norm(p.name).split(/\s+/)[0] ?? "";
    if (first) firstNames.set(first, [...(firstNames.get(first) ?? []), p]);
  }
  const boundary = (i: number) => i >= lower.length || !/[a-z0-9]/.test(lower[i]!);
  for (let at = lower.indexOf("@"); at !== -1; at = lower.indexOf("@", at + 1)) {
    if (at > 0 && /[a-z0-9.]/.test(lower[at - 1]!)) continue; // an email address
    const rest = lower.slice(at + 1);
    const full = [...people].sort((a, b) => b.name.length - a.name.length).find((p) => rest.startsWith(norm(p.name)) && boundary(at + 1 + p.name.length));
    if (full) {
      found.set(full.userId, full);
      continue;
    }
    const word = /^[a-z0-9'-]+/.exec(rest)?.[0];
    const same = word ? firstNames.get(word) : undefined;
    if (same?.length === 1) found.set(same[0]!.userId, same[0]!);
  }
  return [...found.values()];
}

/** The "@query" being typed at the cursor, for the mention picker; null when not in one. */
export function mentionQueryAt(text: string, cursor: number): { start: number; query: string } | null {
  const before = text.slice(0, cursor);
  const m = /(^|[\s(])@([^\s@]{0,30}(?: [^\s@]{0,30})?)$/.exec(before);
  if (!m) return null;
  return { start: cursor - m[2]!.length - 1, query: m[2]! };
}

// ---------------------------------------------------------------------------
// Ask Roster (AI2)

export const ASK_MAX = 200;
export const AskInput = z.object({ question: patientSafe(z.string().trim().min(3).max(ASK_MAX)) });
export type AskInput = z.infer<typeof AskInput>;

export const ASK_INTENTS = ["open_shifts", "who_works", "scribe_schedule", "call_outs", "time_off", "not_clocked_in", "late", "fill_rate", "hours", "approvals"] as const;
export type AskIntent = (typeof ASK_INTENTS)[number];

export const ASK_INTENT_LABELS: Record<AskIntent, string> = {
  open_shifts: "Open shifts",
  who_works: "Who is working",
  scribe_schedule: "A scribe's shifts",
  call_outs: "Call-outs",
  time_off: "Who is off",
  not_clocked_in: "Not clocked in",
  late: "Late arrivals",
  fill_rate: "Coverage",
  hours: "Hours worked",
  approvals: "Waiting for approval",
};

export const ASK_RANGES = ["today", "tomorrow", "this_week", "next_week", "last_week", "next_7_days", "last_7_days", "this_month", "last_month", "last_30_days", "next_30_days"] as const;
export type AskRange = (typeof ASK_RANGES)[number];

export const ASK_RANGE_LABELS: Record<AskRange, string> = {
  today: "today",
  tomorrow: "tomorrow",
  this_week: "this week",
  next_week: "next week",
  last_week: "last week",
  next_7_days: "the next 7 days",
  last_7_days: "the last 7 days",
  this_month: "this month",
  last_month: "last month",
  last_30_days: "the last 30 days",
  next_30_days: "the next 30 days",
};

/** Example questions shown under the box. */
export const ASK_EXAMPLES = [
  "What's open tomorrow?",
  "Who called out this week?",
  "Who is off next week?",
  "Who hasn't clocked in today?",
  "What was our coverage last month?",
];

export interface AskPlan {
  intent: AskIntent;
  range: AskRange;
  scribeId: string | null;
  providerId: string | null;
  siteId: string | null;
}

interface Named {
  id: string;
  name: string;
}

export interface AskVocabulary {
  scribes: Named[];
  providers: Named[];
  sites: Named[];
}

/** The range a question's words point at; def when none. */
export function rangeFrom(q: string, def: AskRange): AskRange {
  const s = norm(q);
  if (/\b(tomorrow|tmrw)\b/.test(s)) return "tomorrow";
  if (/\btoday|tonight|this morning|right now|\bnow\b/.test(s)) return "today";
  if (/\bnext week\b/.test(s)) return "next_week";
  if (/\blast week\b|\bpast week\b/.test(s)) return "last_week";
  if (/\bthis week\b/.test(s)) return "this_week";
  if (/\blast month\b|\bpast month\b/.test(s)) return "last_month";
  if (/\bthis month\b/.test(s)) return "this_month";
  if (/\blast 30\b|\bpast 30\b/.test(s)) return "last_30_days";
  if (/\bnext 30\b|\bnext month\b/.test(s)) return "next_30_days";
  if (/\blast 7\b|\bpast 7\b|\blast few days\b/.test(s)) return "last_7_days";
  if (/\bnext 7\b|\bcoming days\b|\bthis coming\b/.test(s)) return "next_7_days";
  return def;
}

/** The entity whose name (or a 3+ letter word of it) appears in the question; longest match first. */
export function nameIn<T extends Named>(q: string, list: T[]): T | null {
  const s = ` ${norm(q).replace(/['’]s\b/g, "").replace(/[^a-z0-9 ]+/g, " ")} `;
  let best: { item: T; score: number } | null = null;
  for (const item of list) {
    const n = norm(item.name).replace(/^dr\.?\s+/, "").replace(/[^a-z0-9 ]+/g, " ").trim();
    if (!n) continue;
    if (s.includes(` ${n} `)) {
      const score = 100 + n.length;
      if (!best || score > best.score) best = { item, score };
      continue;
    }
    const words = n.split(/\s+/).filter((w) => w.length >= 3);
    const hits = words.filter((w) => s.includes(` ${w} `)).length;
    if (hits && (!best || hits > best.score)) best = { item, score: hits };
  }
  return best?.item ?? null;
}

/**
 * The plain keyword reading of a question. Used when the AI is unavailable, and as the
 * baseline the AI's reading is checked against. Null when the question isn't one we answer.
 */
export function planQuestion(q: string, vocab: AskVocabulary): AskPlan | null {
  const s = norm(q);
  const scribe = nameIn(q, vocab.scribes);
  const provider = nameIn(q, vocab.providers);
  const site = nameIn(q, vocab.sites);
  const base = { scribeId: scribe?.id ?? null, providerId: provider?.id ?? null, siteId: site?.id ?? null };
  let intent: AskIntent | null = null;
  let def: AskRange = "next_7_days";
  if (/clock(ed)?[ -]?in|clocked|no[ -]show|not here|missing/.test(s)) {
    intent = "not_clocked_in";
    def = "today";
  } else if (/call(ed)?[ -]?out|sick|called off/.test(s)) {
    intent = "call_outs";
    def = "this_week";
  } else if (/\blate\b|lateness|running late|tardy/.test(s)) {
    intent = "late";
    def = "last_30_days";
  } else if (/time off|\boff\b|vacation|pto|leave|away/.test(s)) {
    intent = "time_off";
    def = "next_7_days";
  } else if (/approv|waiting|pending|to decide|requests?\b/.test(s)) {
    intent = "approvals";
    def = "today";
  } else if (/coverage|fill rate|filled|covered|unfilled/.test(s)) {
    intent = "fill_rate";
    def = "last_30_days";
  } else if (/\bhours?\b|overtime/.test(s)) {
    intent = "hours";
    def = "this_week";
  } else if (/\bopen\b|uncovered|need(s)? (a )?scribe|gaps?/.test(s)) {
    intent = "open_shifts";
    def = "next_7_days";
  } else if (/who('?s| is| are)? (working|on|scheduled)|working|scheduled|schedule|shifts?/.test(s)) {
    intent = scribe ? "scribe_schedule" : "who_works";
    def = scribe ? "next_7_days" : "today";
  }
  if (!intent) return null;
  return { intent, range: rangeFrom(q, def), ...base };
}

/** Dates (YYYY-MM-DD, inclusive) a range covers, from today in the org's time zone. Weeks start Monday. */
export function rangeDates(range: AskRange, today: string): { from: string; to: string } {
  const d = (iso: string, days: number) => {
    const t = new Date(`${iso}T12:00:00Z`);
    t.setUTCDate(t.getUTCDate() + days);
    return t.toISOString().slice(0, 10);
  };
  const weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const monday = d(today, -weekday);
  const [y, m] = today.split("-").map(Number) as [number, number];
  const monthStart = `${y}-${String(m).padStart(2, "0")}-01`;
  const nextMonthStart = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const prevMonthStart = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
  switch (range) {
    case "today":
      return { from: today, to: today };
    case "tomorrow":
      return { from: d(today, 1), to: d(today, 1) };
    case "this_week":
      return { from: monday, to: d(monday, 6) };
    case "next_week":
      return { from: d(monday, 7), to: d(monday, 13) };
    case "last_week":
      return { from: d(monday, -7), to: d(monday, -1) };
    case "next_7_days":
      return { from: today, to: d(today, 6) };
    case "last_7_days":
      return { from: d(today, -6), to: today };
    case "this_month":
      return { from: monthStart, to: d(nextMonthStart, -1) };
    case "last_month":
      return { from: prevMonthStart, to: d(monthStart, -1) };
    case "last_30_days":
      return { from: d(today, -29), to: today };
    case "next_30_days":
      return { from: today, to: d(today, 29) };
  }
}

export interface AskAnswer {
  question: string;
  plan: AskPlan | null;
  /** "Open shifts · tomorrow · Northside Clinic". */
  heading: string | null;
  /** The answer in words: AI-worded when byAi, otherwise the computed sentence. */
  answer: string;
  /** The computed sentence the answer must stay true to. */
  facts: string;
  rows: TodayRow[];
  /** More rows than shown. */
  more: number;
  byAi: boolean;
}

// ---------------------------------------------------------------------------
// Explain this shift (AI6)

export interface ShiftStory {
  shiftId: string;
  label: string;
  /** Oldest first. */
  events: { at: string; who: string; what: string }[];
  /** The plain account the AI words; also the fallback. */
  facts: string;
  summary: string;
  byAi: boolean;
}

/** One plain paragraph from a Shift's events. */
export function storyFacts(label: string, events: { at: string; who: string; what: string }[], status: string, scribeName: string | null): string {
  const now = status === "cancelled" ? "It is cancelled." : scribeName ? `${scribeName} has it now.` : "It is open now.";
  if (!events.length) return `${label}. Nothing has happened to this shift since it was created. ${now}`;
  const lines = events.slice(-12).map((e) => `${e.at.slice(0, 10)}: ${e.who} ${e.what.replace(/\.$/, "")}.`);
  return `${label}. ${events.length} change${events.length === 1 ? "" : "s"} on record. ${lines.join(" ")} ${now}`;
}
