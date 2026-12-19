/**
 * Senior Chief and leadership tools (round-three ideas WS7, docs/adr/0048): the weekly chief
 * check-in pack (SEN1), the regular scribe board (SEN2), Division goals (SEN3), end-of-day
 * summaries (SEN4), new scribe check-in reminders (CHF4) and the preference sheet summary (CHF5).
 * Pure rules and API shapes; the API computes, the web app shows.
 */
import { z } from "zod";
import { addDays } from "./schedule";
import { weekOf } from "./coverage";
import { patientSafe } from "./patient-info";

const id = z.string().min(1);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ref = z.object({ id: z.string(), name: z.string() });

// ---------------------------------------------------------------------------
// Division goals (SEN3)

export const GOAL_METRICS = ["fill_rate", "time_to_fill", "late_corrections", "call_outs"] as const;
export const GoalMetric = z.enum(GOAL_METRICS);
export type GoalMetric = z.infer<typeof GoalMetric>;

export const GOAL_METRIC_LABEL: Record<GoalMetric, string> = {
  fill_rate: "Fill rate",
  time_to_fill: "Time to fill",
  late_corrections: "Late time card corrections",
  call_outs: "Call-outs",
};

/** How each metric reads: fill rate is a share (0..1) and higher is better; the rest are lower-is-better counts or hours. */
export const GOAL_METRIC_UNIT: Record<GoalMetric, "share" | "hours" | "count"> = {
  fill_rate: "share",
  time_to_fill: "hours",
  late_corrections: "count",
  call_outs: "count",
};
export const HIGHER_IS_BETTER: Record<GoalMetric, boolean> = { fill_rate: true, time_to_fill: false, late_corrections: false, call_outs: false };

export const GOAL_PERIODS = ["week", "month"] as const;
export const GoalPeriod = z.enum(GOAL_PERIODS);
export type GoalPeriod = z.infer<typeof GoalPeriod>;

export const DivisionGoalInput = z
  .object({
    divisionId: id,
    metric: GoalMetric,
    /** Fill rate as a share (0.95 = 95%); time to fill in hours; the others as counts per period. */
    target: z.number().min(0).max(10_000),
    period: GoalPeriod,
  })
  .refine((g) => g.metric !== "fill_rate" || g.target <= 1, { message: "Fill rate is a share between 0 and 1.", path: ["target"] });
export type DivisionGoalInput = z.infer<typeof DivisionGoalInput>;

export type GoalStatus = "met" | "close" | "behind" | "no_data";

/**
 * Whether a goal is met. "Close" leaves a little room: within 5 points of a fill rate target, or
 * up to a quarter over a lower-is-better target (at least 1 for counts).
 */
export function goalStatus(metric: GoalMetric, target: number, actual: number | null, close: { points: number; percent: number } = { points: 5, percent: 25 }): GoalStatus {
  if (actual === null) return "no_data";
  if (HIGHER_IS_BETTER[metric]) {
    if (actual >= target) return "met";
    return actual >= target - close.points / 100 ? "close" : "behind";
  }
  if (actual <= target) return "met";
  const slack = Math.max(target * (close.percent / 100), GOAL_METRIC_UNIT[metric] === "count" ? 1 : 0);
  return actual <= target + slack ? "close" : "behind";
}

export const GOAL_STATUS_LABEL: Record<GoalStatus, string> = { met: "On track", close: "Close", behind: "Behind", no_data: "No data yet" };

/** The current period a goal is measured over, from its first day to today: this Sunday-to-Saturday week, or this month. */
export function goalPeriodRange(period: GoalPeriod, today: string): { from: string; to: string } {
  return period === "week" ? { from: weekOf(today), to: today } : { from: `${today.slice(0, 7)}-01`, to: today };
}

/** The last n whole weeks before this one (oldest first), Sunday to Saturday. */
export function pastWeeks(today: string, n: number): { from: string; to: string }[] {
  const thisWeek = weekOf(today);
  return Array.from({ length: n }, (_, i) => {
    const from = addDays(thisWeek, -7 * (n - i));
    return { from, to: addDays(from, 6) };
  });
}

/** Shows a metric value: "92%", "6 h", "3". */
export function formatGoalValue(metric: GoalMetric, v: number | null): string {
  if (v === null) return "–";
  const unit = GOAL_METRIC_UNIT[metric];
  if (unit === "share") return `${Math.round(v * 100)}%`;
  if (unit === "hours") return `${Math.round(v * 10) / 10} h`;
  return String(Math.round(v));
}

/** Facts for one Division over a date range. */
export const DivisionNumbers = z.object({
  /** Shifts that day range that weren't cancelled, and how many had a Scribe. */
  total: z.number().int(),
  assigned: z.number().int(),
  fillRate: z.number().nullable(),
  /** Median hours from opening to filled, for Shifts filled in the range. */
  timeToFill: z.number().nullable(),
  lateCorrections: z.number().int(),
  callOuts: z.number().int(),
});
export type DivisionNumbers = z.infer<typeof DivisionNumbers>;

export function metricValue(n: DivisionNumbers, metric: GoalMetric): number | null {
  switch (metric) {
    case "fill_rate":
      return n.fillRate;
    case "time_to_fill":
      return n.timeToFill;
    case "late_corrections":
      return n.lateCorrections;
    case "call_outs":
      return n.callOuts;
  }
}

export const GoalProgress = z.object({
  id,
  divisionId: id,
  divisionName: z.string(),
  metric: GoalMetric,
  target: z.number(),
  period: GoalPeriod,
  from: date,
  to: date,
  actual: z.number().nullable(),
  status: z.enum(["met", "close", "behind", "no_data"]),
  /** The last 6 whole weeks, oldest first, for a weekly trend. */
  weeks: z.array(z.object({ from: date, actual: z.number().nullable(), status: z.enum(["met", "close", "behind", "no_data"]) })),
  /** Whether this person may change the goal (senior roles, or a chief for their own Division). */
  canEdit: z.boolean(),
});
export type GoalProgress = z.infer<typeof GoalProgress>;

// ---------------------------------------------------------------------------
// Weekly chief check-in pack (SEN1)

export const CHECK_IN_TOPIC_MAX = 300;
export const CheckInTopicInput = z.object({ chiefUserId: id, text: patientSafe(z.string().trim().min(1).max(CHECK_IN_TOPIC_MAX)) });
export type CheckInTopicInput = z.infer<typeof CheckInTopicInput>;

export const CheckInPack = z.object({
  chief: ref,
  divisions: z.array(ref),
  /** The week the pack is about (last 7 days to yesterday) and the week before, to compare. */
  from: date,
  to: date,
  numbers: DivisionNumbers,
  previous: DivisionNumbers,
  approvalsWaiting: z.array(z.object({ key: z.string(), label: z.string(), count: z.number().int() })),
  lateCorrections: z.number().int(),
  overdueTasks: z.array(z.object({ id, title: z.string(), dueDate: date })),
  goals: z.array(GoalProgress),
  wins: z.array(z.object({ scribeName: z.string(), from: z.string(), message: z.string(), at: z.string(), peer: z.boolean() })),
  topics: z.array(z.object({ id, text: z.string(), by: z.string(), createdAt: z.string() })),
  /** A short paragraph. Facts come from Roster; AI only words them (byAi). */
  summary: z.string(),
  byAi: z.boolean(),
});
export type CheckInPack = z.infer<typeof CheckInPack>;

const pct = (v: number | null) => (v === null ? "no shifts" : `${Math.round(v * 100)}%`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The pack's facts as a plain paragraph: the fallback, and what the AI is asked to stay true to. */
export function packFactsParagraph(p: Omit<CheckInPack, "summary" | "byAi">): string {
  const parts: string[] = [];
  const n = p.numbers;
  const trend = n.fillRate !== null && p.previous.fillRate !== null ? (n.fillRate > p.previous.fillRate + 0.01 ? ", up from" : n.fillRate < p.previous.fillRate - 0.01 ? ", down from" : ", about the same as") + ` ${pct(p.previous.fillRate)} the week before` : "";
  parts.push(`Last week ${p.chief.name}'s divisions filled ${pct(n.fillRate)} of ${plural(n.total, "shift")}${trend}.`);
  if (n.timeToFill !== null) parts.push(`Open shifts took ${Math.round(n.timeToFill)} hours to fill (median).`);
  parts.push(`There ${n.callOuts === 1 ? "was" : "were"} ${plural(n.callOuts, "call-out")} and ${plural(p.lateCorrections, "late time card correction")}.`);
  const waiting = p.approvalsWaiting.reduce((s, a) => s + a.count, 0);
  if (waiting) parts.push(`${plural(waiting, "approval")} ${waiting === 1 ? "is" : "are"} waiting.`);
  if (p.overdueTasks.length) parts.push(`${plural(p.overdueTasks.length, "task")} ${p.overdueTasks.length === 1 ? "is" : "are"} overdue.`);
  const behind = p.goals.filter((g) => g.status === "behind");
  const met = p.goals.filter((g) => g.status === "met");
  if (behind.length) parts.push(`Behind on ${behind.map((g) => `${GOAL_METRIC_LABEL[g.metric].toLowerCase()} (${g.divisionName})`).join(", ")}.`);
  else if (met.length) parts.push(`On track with ${plural(met.length, "goal")}.`);
  if (p.wins.length) parts.push(`${plural(p.wins.length, "thank-you")} for scribes this week.`);
  return parts.join(" ");
}

// ---------------------------------------------------------------------------
// Regular scribe board (SEN2)

export const BOARD_FLAGS = ["no_regular", "no_backup", "one_trained"] as const;
export type BoardFlag = (typeof BOARD_FLAGS)[number];
export const BOARD_FLAG_LABEL: Record<BoardFlag, string> = {
  no_regular: "No regular scribe",
  no_backup: "No backup",
  one_trained: "Only one trained scribe",
};

export const BoardProvider = z.object({
  id,
  name: z.string(),
  divisionId: z.string().nullable(),
  divisionName: z.string(),
  /** The Scribe on most of the Provider's current regular schedules; null = none. */
  regular: ref.nullable(),
  /** The named backup (SEN2). */
  backup: ref.nullable(),
  /** Scribes who have worked with the Provider in the last 6 months or are on their regular schedule. */
  trained: z.array(ref),
  /** Current regular schedules (Weekly Patterns), for changing the regular scribe. */
  patterns: z.number().int(),
  flags: z.array(z.enum(BOARD_FLAGS)),
});
export type BoardProvider = z.infer<typeof BoardProvider>;

export const RegularScribeBoard = z.object({
  providers: z.array(BoardProvider),
  /** Active Scribes the viewer may place, with their Divisions. */
  scribes: z.array(z.object({ id, name: z.string(), divisionIds: z.array(z.string()), inTraining: z.boolean() })),
  divisions: z.array(ref),
});
export type RegularScribeBoard = z.infer<typeof RegularScribeBoard>;

export const SetRegularInput = z.object({ scribeId: id.nullable() });
export const SetBackupScribeInput = z.object({ scribeId: id.nullable() });

/** A provider's warnings on the board. */
export function boardFlags(p: { regular: unknown | null; backup: unknown | null; trained: unknown[]; patterns: number }): BoardFlag[] {
  const out: BoardFlag[] = [];
  if (p.patterns && !p.regular) out.push("no_regular");
  if (!p.backup) out.push("no_backup");
  if (p.trained.length <= 1) out.push("one_trained");
  return out;
}

// ---------------------------------------------------------------------------
// End-of-day summaries (SEN4)

export const DAY_SUMMARY_MAX = 2000;
export const DaySummaryFacts = z.object({
  callOuts: z.array(z.object({ scribe: z.string(), provider: z.string(), status: z.string() })),
  filled: z.number().int(),
  stillOpen: z.number().int(),
  /** Open shifts in the next 2 days. */
  openSoon: z.number().int(),
  checkOutIssues: z.array(z.object({ scribe: z.string(), provider: z.string(), issues: z.array(z.string()), note: z.string().nullable() })),
  concerns: z.array(z.object({ client: z.string(), title: z.string() })),
});
export type DaySummaryFacts = z.infer<typeof DaySummaryFacts>;

export const DaySummary = z.object({
  id,
  userId: id,
  chiefName: z.string(),
  date,
  body: z.string(),
  status: z.enum(["draft", "sent"]),
  facts: DaySummaryFacts,
  sentAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type DaySummary = z.infer<typeof DaySummary>;

export const DaySummaryInput = z.object({ body: patientSafe(z.string().trim().min(1).max(DAY_SUMMARY_MAX)), send: z.boolean().default(false) });
export type DaySummaryInput = z.infer<typeof DaySummaryInput>;

/** The draft a chief starts from: plain sentences from the day's activity. Names only; never patient information. */
export function draftDaySummary(f: DaySummaryFacts, issueLabel: (k: string) => string = (k) => k): string {
  const lines: string[] = [];
  if (f.callOuts.length) lines.push(`Call-outs: ${f.callOuts.map((c) => `${c.scribe} (${c.provider})`).join(", ")}.`);
  else lines.push("No call-outs today.");
  lines.push(`Open shifts: ${f.filled} filled today, ${f.stillOpen} still open${f.openSoon ? `, ${f.openSoon} in the next 2 days` : ""}.`);
  if (f.checkOutIssues.length) lines.push(`Check-out issues: ${f.checkOutIssues.map((i) => `${i.scribe} with ${i.provider}, ${i.issues.map(issueLabel).join(" and ").toLowerCase()}`).join("; ")}.`);
  if (f.concerns.length) lines.push(`Client concerns: ${f.concerns.map((c) => `${c.client}: ${c.title}`).join("; ")}.`);
  lines.push("Anything else:");
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// New scribe check-ins (CHF4)

export const CHECK_IN_MILESTONES = ["day1", "week1", "day30", "day90"] as const;
export const CheckInMilestone = z.enum(CHECK_IN_MILESTONES);
export type CheckInMilestone = z.infer<typeof CheckInMilestone>;
/** Days after the first solo shift. */
export const CHECK_IN_DAYS: Record<CheckInMilestone, number> = { day1: 0, week1: 7, day30: 30, day90: 90 };
export const CHECK_IN_LABEL: Record<CheckInMilestone, string> = { day1: "Day 1", week1: "Week 1", day30: "Day 30", day90: "Day 90" };
/** Check-ins aren't made for milestones more than this many days past (e.g. scribes who went solo long before Roster). */
export const CHECK_IN_GRACE_DAYS = 7;

/** The milestones due by today, from the first solo shift's date, within the grace window. */
export function checkInsDue(firstSolo: string, today: string, graceDays: number = CHECK_IN_GRACE_DAYS): { milestone: CheckInMilestone; dueDate: string }[] {
  return CHECK_IN_MILESTONES.map((m) => ({ milestone: m, dueDate: addDays(firstSolo, CHECK_IN_DAYS[m]) })).filter((x) => x.dueDate <= today && x.dueDate >= addDays(today, -graceDays));
}

export const CheckInView = z.object({
  id,
  scribe: ref,
  milestone: CheckInMilestone,
  dueDate: date,
  taskId: z.string().nullable(),
  doneAt: z.string().nullable(),
});
export type CheckInView = z.infer<typeof CheckInView>;

export const CheckInNoteInput = z.object({ note: patientSafe(z.string().trim().max(2000)).optional() });

// ---------------------------------------------------------------------------
// Preference sheet summary (CHF5)

export const PREFERENCE_POINTS = 5;
export const PREFERENCE_POINT_MAX = 200;
export const PreferenceSummaryInput = z.object({
  /** Pasted text of the preference sheet, when there's no uploaded file (or R2 is off). */
  text: patientSafe(z.string().trim().min(20).max(20_000)).optional(),
  /** An uploaded preference document to read. */
  documentId: id.optional(),
});
export const PreferencePointsInput = z.object({
  points: z.array(patientSafe(z.string().trim().min(1).max(PREFERENCE_POINT_MAX))).min(1).max(10), // the org limit (Settings > People, at most 10) is checked by the API
  approve: z.boolean().default(false),
});

export const PreferenceSummary = z.object({
  providerId: id,
  points: z.array(z.string()),
  status: z.enum(["draft", "approved"]),
  source: z.enum(["file", "text"]),
  fileName: z.string().nullable(),
  byAi: z.boolean(),
  approvedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type PreferenceSummary = z.infer<typeof PreferenceSummary>;

/** Turns AI output into at most `max` (5) short points: one per line, bullets and numbering removed. */
export function parsePoints(text: string, max: number = PREFERENCE_POINTS): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter((l) => l.length >= 3 && !/^(here (are|is)|summary\b)/i.test(l))
    .map((l) => (l.length > PREFERENCE_POINT_MAX ? `${l.slice(0, PREFERENCE_POINT_MAX - 1)}…` : l))
    .slice(0, max);
}

/** Without the AI: the sheet's first meaningful lines or sentences (the caller keeps 5), for the chief to edit. */
export function fallbackPoints(text: string): string[] {
  const lines = text
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim())
    .filter((l) => l.length >= 8);
  return parsePoints(lines.join("\n"), 20);
}
