/**
 * Client tools (ideas round three, workstream 5, docs/adr/0046): what a Client login gets beyond
 * the metrics dashboard (docs/adr/0036), and what the Senior Account Manager gets for them.
 *
 * - CLI1 Upcoming coverage: the next two weeks per Provider per day: covered, being filled or
 *   clinic closed. Never a Scribe's name.
 * - CLI2 Monthly client email: on the 2nd, a draft per Client for last month (numbers computed,
 *   AI only words the highlights) for the account manager to send in one tap.
 * - CLI3 Ask for coverage: a new Provider or an extra clinic day; a new Provider joins the
 *   Client's new provider pipeline (SAM5) at "requested".
 * - CLI4 Raise a concern: writes into the concerns tracker (SAM3, client-success.ts).
 * - CLI5 Any month as a print-ready report (preset "month" in client-portal.ts).
 * - CLI6 Client satisfaction: one question a quarter on a later sign-in; feeds client health.
 * - ONB6 Welcome: what each number means, and the monthly email offer, on first sign-in.
 *
 * Every free-text field is patientSafe() (docs/adr/0004).
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";
import { quarterOf } from "./admin-health";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const DAY = 86_400_000;
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// ONB6 What each number means (welcome and the "What does this mean?" links).

export const CLIENT_METRICS = ["hours", "hoursPerWeek", "coverage", "providers", "fillRate", "onTime", "clinicDays", "scribes"] as const;
export type ClientMetric = (typeof CLIENT_METRICS)[number];

export const CLIENT_METRIC_GUIDE: Record<ClientMetric, { label: string; meaning: string; how: string }> = {
  hours: {
    label: "Scribe hours",
    meaning: "How much scribe support your providers got. Each scribe hour is an hour a provider didn't spend on documentation.",
    how: "Scheduled hours of every shift a scribe covered for your providers in the dates you picked.",
  },
  hoursPerWeek: {
    label: "Hours per week",
    meaning: "The same hours as a weekly average, so short and long date ranges compare fairly.",
    how: "Scribe hours divided by the number of weeks in the range.",
  },
  coverage: {
    label: "Coverage",
    meaning: "How often a provider who needed a scribe had one.",
    how: "Shifts with a scribe out of every shift your providers needed one for. Cancelled clinics don't count.",
  },
  providers: {
    label: "Providers supported",
    meaning: "How many of your providers worked with a scribe.",
    how: "Providers who worked with a scribe at least once in the range.",
  },
  fillRate: {
    label: "Gaps filled",
    meaning: "When a scribe couldn't make it (time off, illness, a new provider), how often we found someone else.",
    how: "Reopened shifts that another scribe took, out of every shift that reopened.",
  },
  onTime: {
    label: "On-time starts",
    meaning: "How often the scribe was there when clinic started.",
    how: "Shifts where the scribe clocked in on time, out of shifts with a clock-in. Excused shifts don't count.",
  },
  clinicDays: {
    label: "Clinic days",
    meaning: "Days your providers had scribe support.",
    how: "Days with at least one scribe working for your providers.",
  },
  scribes: {
    label: "Scribes on your team",
    meaning: "How many different scribes worked with your providers. We never show their names here.",
    how: "Different scribes who worked with your providers in the range.",
  },
};

export const ClientWelcomeInput = z.object({ monthlyEmail: z.boolean() });
export type ClientWelcomeInput = z.infer<typeof ClientWelcomeInput>;

export const ClientMonthlyEmailPref = z.object({ on: z.boolean() });

/** What the client portal needs to know when it opens. */
export const ClientHome = z.object({
  /** False until they close the welcome (ONB6). */
  welcomed: z.boolean(),
  /** They get the monthly email (CLI2). On unless they turned it off. */
  monthlyEmail: z.boolean(),
  /** The quarter to ask about (CLI6), or null when there's nothing to ask now. */
  satisfactionDue: z.string().nullable(),
});
export type ClientHome = z.infer<typeof ClientHome>;

// ---------------------------------------------------------------------------
// CLI1 Upcoming coverage view.

export const UPCOMING_DAYS = 14;
export const UPCOMING_STATUSES = ["covered", "filling", "closed"] as const;
export type UpcomingStatus = (typeof UPCOMING_STATUSES)[number];
export const UPCOMING_LABELS: Record<UpcomingStatus, string> = { covered: "Covered", filling: "Being filled", closed: "Clinic closed" };

export const UpcomingCell = z.object({ status: z.enum(UPCOMING_STATUSES), shifts: z.number().int() });
export type UpcomingCell = z.infer<typeof UpcomingCell>;

export const ClientUpcoming = z.object({
  client: z.object({ id, name: z.string() }),
  from: isoDate,
  to: isoDate,
  days: z.array(isoDate),
  providers: z.array(
    z.object({
      id,
      name: z.string(),
      department: z.string().nullable(),
      /** Date to the day's status; a day with no clinic is missing. */
      cells: z.record(z.string(), UpcomingCell),
    }),
  ),
  totals: z.object({ covered: z.number().int(), filling: z.number().int(), closed: z.number().int() }),
});
export type ClientUpcoming = z.infer<typeof ClientUpcoming>;

/** One Shift as the upcoming view needs it: no Scribe, only whether one is on it. */
export interface UpcomingFact {
  date: string;
  providerId: string;
  status: "assigned" | "open" | "cancelled";
  hasScribe: boolean;
}

/** The days the view covers: today and the next 13. */
export function upcomingDays(today: string, n = UPCOMING_DAYS): string[] {
  return Array.from({ length: n }, (_, i) => addDays(today, i));
}

/** A Shift's status for the client: a Shift still looking for a Scribe is "being filled". */
export function upcomingStatusOf(f: Pick<UpcomingFact, "status" | "hasScribe">): UpcomingStatus {
  if (f.status === "cancelled") return "closed";
  return f.status === "assigned" && f.hasScribe ? "covered" : "filling";
}

/**
 * A day with several Shifts for one Provider shows the status that needs the most attention:
 * being filled, then covered, then closed (a closed morning and a covered afternoon is covered).
 */
export function upcomingCell(facts: readonly Pick<UpcomingFact, "status" | "hasScribe">[]): UpcomingCell {
  const live = facts.filter((f) => f.status !== "cancelled");
  const status: UpcomingStatus = live.some((f) => upcomingStatusOf(f) === "filling") ? "filling" : live.length ? "covered" : "closed";
  return { status, shifts: status === "closed" ? facts.length : live.length };
}

export function buildUpcoming(a: {
  client: { id: string; name: string };
  days: string[];
  facts: readonly UpcomingFact[];
  providers: ReadonlyMap<string, { name: string; department: string | null }>;
}): ClientUpcoming {
  const byProvider = new Map<string, Map<string, UpcomingFact[]>>();
  for (const f of a.facts) {
    if (!a.days.includes(f.date)) continue;
    const days = byProvider.get(f.providerId) ?? new Map<string, UpcomingFact[]>();
    days.set(f.date, [...(days.get(f.date) ?? []), f]);
    byProvider.set(f.providerId, days);
  }
  const totals = { covered: 0, filling: 0, closed: 0 };
  const providers = [...byProvider.entries()]
    .map(([pid, days]) => {
      const cells: Record<string, UpcomingCell> = {};
      for (const [date, fs] of days) {
        const cell = upcomingCell(fs);
        cells[date] = cell;
        totals[cell.status]++;
      }
      const p = a.providers.get(pid);
      return { id: pid, name: p?.name ?? "Provider", department: p?.department ?? null, cells };
    })
    // Providers with days being filled first, then by name.
    .sort((x, y) => {
      const fx = Object.values(x.cells).some((c) => c.status === "filling") ? 0 : 1;
      const fy = Object.values(y.cells).some((c) => c.status === "filling") ? 0 : 1;
      return fx - fy || x.name.localeCompare(y.name);
    });
  return { client: a.client, from: a.days[0]!, to: a.days.at(-1)!, days: a.days, providers, totals };
}

// ---------------------------------------------------------------------------
// CLI2 Monthly client email.

/** Drafts are made on this day of the month, for the month before. */
export const MONTHLY_EMAIL_DAY = 2;

export const MONTHLY_EMAIL_STATUSES = ["draft", "sent"] as const;
export type MonthlyEmailStatus = (typeof MONTHLY_EMAIL_STATUSES)[number];

/** The numbers behind one month's email. All computed; the AI only words the highlights. */
export interface MonthlyEmailFacts {
  client: string;
  /** YYYY-MM */
  month: string;
  monthLabel: string;
  hours: number;
  previousHours: number;
  covered: number;
  requested: number;
  coverage: number | null;
  fillRate: number | null;
  onTimeRate: number | null;
  providers: number;
  topProviders: { name: string; hours: number }[];
  concernsResolved: number;
  concernsOpen: number;
  newProvidersLive: number;
}

export const MonthlyEmailView = z.object({
  id,
  clientId: id,
  month: z.string(),
  monthLabel: z.string(),
  subject: z.string(),
  body: z.string(),
  status: z.enum(MONTHLY_EMAIL_STATUSES),
  /** True when the AI worded the highlights; false = the plain version. */
  byAi: z.boolean(),
  createdAt: z.string(),
  sentAt: z.string().nullable(),
  sentBy: z.string().nullable(),
  sentTo: z.number().int(),
});
export type MonthlyEmailView = z.infer<typeof MonthlyEmailView>;

export const MonthlyEmailEdit = z.object({
  subject: patientSafe(z.string().trim().min(1, "Add a subject.").max(200)),
  body: patientSafe(z.string().trim().min(1, "The email is empty.").max(8000)),
});
export type MonthlyEmailEdit = z.infer<typeof MonthlyEmailEdit>;

export const MonthlyEmailSettingsInput = z.object({ autoSend: z.boolean() });
export type MonthlyEmailSettingsInput = z.infer<typeof MonthlyEmailSettingsInput>;

export const MonthlyEmailRecipient = z.object({ name: z.string(), email: z.string(), on: z.boolean() });
export type MonthlyEmailRecipient = z.infer<typeof MonthlyEmailRecipient>;

export const ClientToolsDetail = z.object({
  /** Send the monthly email without review (CLI2). Off by default. */
  autoSend: z.boolean(),
  recipients: z.array(MonthlyEmailRecipient),
  emails: z.array(MonthlyEmailView),
});
export type ClientToolsDetail = z.infer<typeof ClientToolsDetail>;

/** YYYY-MM of the month before `today`'s month. */
export function previousMonth(today: string): string {
  const [y, m] = today.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
}

export function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

const pctText = (r: number | null) => (r === null ? "not measured" : `${Math.round(r * 100)}%`);
const hoursText = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });

/** The plain highlights: the fallback, and what the AI is asked to stay true to. */
export function monthlyHighlights(f: MonthlyEmailFacts): string[] {
  const lines: string[] = [];
  if (!f.requested) {
    lines.push(`No scribe shifts were scheduled for your providers in ${f.monthLabel}.`);
    return lines;
  }
  const change = f.previousHours ? Math.round(((f.hours - f.previousHours) / f.previousHours) * 100) : null;
  lines.push(
    `Your providers had ${hoursText(f.hours)} hours of scribe support in ${f.monthLabel}${change === null ? "" : change === 0 ? ", the same as the month before" : `, ${change > 0 ? "up" : "down"} ${Math.abs(change)}% on the month before`}.`,
  );
  lines.push(`${f.covered} of ${f.requested} shifts had a scribe (${pctText(f.coverage)} coverage) across ${f.providers} ${f.providers === 1 ? "provider" : "providers"}.`);
  if (f.fillRate !== null) lines.push(`When a scribe couldn't make it, we found someone else ${pctText(f.fillRate)} of the time.`);
  if (f.onTimeRate !== null) lines.push(`Scribes started on time ${pctText(f.onTimeRate)} of the time.`);
  if (f.newProvidersLive) lines.push(`${f.newProvidersLive} new ${f.newProvidersLive === 1 ? "provider started" : "providers started"} working with a scribe.`);
  if (f.concernsResolved) lines.push(`We resolved ${f.concernsResolved} ${f.concernsResolved === 1 ? "concern" : "concerns"} you raised.`);
  return lines;
}

/** Subject and body around the highlights (plain text, like every Roster email). */
export function monthlyEmailText(f: MonthlyEmailFacts, highlights: string, link: string): { subject: string; body: string } {
  const top = f.topProviders.length ? `\n\nProviders with the most scribe hours:\n${f.topProviders.map((p) => `- ${p.name}: ${hoursText(p.hours)} hours`).join("\n")}` : "";
  const numbers = f.requested
    ? `\n\nThe numbers for ${f.monthLabel}:\n- Scribe hours: ${hoursText(f.hours)}\n- Shifts covered: ${f.covered} of ${f.requested} (${pctText(f.coverage)})\n- Gaps filled: ${pctText(f.fillRate)}\n- On-time starts: ${pctText(f.onTimeRate)}\n- Providers supported: ${f.providers}`
    : "";
  return {
    subject: `${f.client}: your scribe summary for ${f.monthLabel}`,
    body: `Hello,\n\nHere is your scribe support summary for ${f.monthLabel}.\n\n${highlights}${numbers}${top}\n\nSee every number, any month, or download a PDF on your dashboard:\n${link}\n\nReply to this email with any questions.`,
  };
}

// ---------------------------------------------------------------------------
// CLI3 Ask for coverage.

export const COVERAGE_ASK_KINDS = ["new_provider", "extra_day"] as const;
export type CoverageAskKind = (typeof COVERAGE_ASK_KINDS)[number];
export const COVERAGE_ASK_KIND_LABELS: Record<CoverageAskKind, string> = { new_provider: "A new provider", extra_day: "An extra clinic day" };

export const COVERAGE_ASK_STATUSES = ["received", "in_progress", "done", "declined"] as const;
export type CoverageAskStatus = (typeof COVERAGE_ASK_STATUSES)[number];
/** What the client reads. */
export const COVERAGE_ASK_STATUS_LABELS: Record<CoverageAskStatus, string> = { received: "Received", in_progress: "We're working on it", done: "Done", declined: "Not possible" };

export const CoverageAskInput = z
  .object({
    kind: z.enum(COVERAGE_ASK_KINDS),
    /** An extra clinic day: which of their Providers. */
    providerId: id.nullish(),
    /** A new provider: their name, or the role if not known yet. */
    providerName: z.string().trim().max(120).nullish(),
    specialty: z.string().trim().max(80).nullish(),
    siteId: id.nullish(),
    fromDate: isoDate,
    toDate: isoDate.nullish(),
    notes: patientSafe(z.string().trim().max(1000)).nullish(),
  })
  .refine((a) => a.kind !== "new_provider" || !!a.providerName, { message: "Name the provider, or the role if you don't know yet.", path: ["providerName"] })
  .refine((a) => a.kind !== "extra_day" || !!a.providerId, { message: "Pick the provider.", path: ["providerId"] })
  .refine((a) => !a.toDate || a.toDate >= a.fromDate, { message: "The end date is before the start date.", path: ["toDate"] });
export type CoverageAskInput = z.infer<typeof CoverageAskInput>;

export const CoverageAskUpdate = z.object({
  status: z.enum(COVERAGE_ASK_STATUSES).optional(),
  /** What the client sees about it; null = nothing. */
  statusNote: patientSafe(z.string().trim().max(500)).nullish(),
});
export type CoverageAskUpdate = z.infer<typeof CoverageAskUpdate>;

export const CoverageAskView = z.object({
  id,
  kind: z.enum(COVERAGE_ASK_KINDS),
  /** "Dr. Lee (Cardiology)" or the Provider's name. */
  what: z.string(),
  site: z.string().nullable(),
  fromDate: isoDate,
  toDate: isoDate.nullable(),
  notes: z.string().nullable(),
  status: z.enum(COVERAGE_ASK_STATUSES),
  statusNote: z.string().nullable(),
  /** A new provider's stage in the pipeline (SAM5), shown to the client too. */
  pipelineStage: z.string().nullable(),
  askedOn: isoDate,
  askedBy: z.string().nullable(),
  /** Managers only. */
  taskId: z.string().nullable().optional(),
});
export type CoverageAskView = z.infer<typeof CoverageAskView>;

/** A new provider's request follows its pipeline stage (SAM5) until someone sets it by hand. */
export function askStatusFromStage(stage: string): CoverageAskStatus {
  if (stage === "live") return "done";
  if (stage === "cancelled") return "declined";
  if (stage === "requested") return "received";
  return "in_progress";
}

/** Providers and Sites a client login can pick in its forms: names only. */
export const ClientPickLists = z.object({
  providers: z.array(z.object({ id, name: z.string() })),
  sites: z.array(z.object({ id, name: z.string() })),
});
export type ClientPickLists = z.infer<typeof ClientPickLists>;

// ---------------------------------------------------------------------------
// CLI6 Client satisfaction check.

/** A login isn't asked in their first days, so the welcome and the question never meet. */
export const SATISFACTION_FIRST_ASK_DAYS = 7;
/** Answers from this many days back count towards client health. */
export const SATISFACTION_WINDOW_DAYS = 180;
export const SATISFACTION_QUESTION = "How happy are you with your scribe support?";
export const SATISFACTION_SCALE: Record<1 | 2 | 3 | 4 | 5, string> = { 1: "Very unhappy", 2: "Unhappy", 3: "Okay", 4: "Happy", 5: "Very happy" };

export const SatisfactionInput = z.object({
  /** 1 to 5, or null to skip this quarter. */
  score: z.number().int().min(1).max(5).nullable(),
  comment: patientSafe(z.string().trim().max(1000)).nullish(),
});
export type SatisfactionInput = z.infer<typeof SatisfactionInput>;

/** Ask this quarter's question when they've had a week with Roster and haven't answered or skipped it. */
export function satisfactionDue(a: { welcomedOn: string | null; answeredQuarters: readonly string[]; today: string; firstAskDays?: number }): string | null {
  if (!a.welcomedOn || a.welcomedOn > addDays(a.today, -(a.firstAskDays ?? SATISFACTION_FIRST_ASK_DAYS))) return null;
  const q = quarterOf(a.today);
  return a.answeredQuarters.includes(q) ? null : q;
}

/** Average of the scores (skips don't count), one decimal; null when nobody answered. */
export function satisfactionAverage(scores: readonly (number | null)[]): number | null {
  const s = scores.filter((x): x is number => x !== null);
  return s.length ? Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10 : null;
}

export const SatisfactionSummary = z.object({
  /** Average over SATISFACTION_WINDOW_DAYS: what client health reads. */
  average: z.number().nullable(),
  answers: z.number().int(),
  byQuarter: z.array(z.object({ quarter: z.string(), average: z.number().nullable(), answers: z.number().int(), skipped: z.number().int() })),
  recent: z.array(z.object({ quarter: z.string(), score: z.number().int().nullable(), comment: z.string().nullable(), by: z.string().nullable(), on: z.string() })),
});
export type SatisfactionSummary = z.infer<typeof SatisfactionSummary>;
