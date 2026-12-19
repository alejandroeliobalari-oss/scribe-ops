/**
 * Senior Account Manager tools (ideas round three, workstream 4, docs/adr/0045).
 *
 * - SAM2 All-clients overview and SAM1 Client health score: computed here from Roster's own
 *   numbers (docs/adr/0020); the weights below are the only knobs and the page shows them.
 * - SAM3 Client concerns, SAM4 Client meeting log, SAM5 New provider pipeline,
 *   SAM6 Contract and review dates, SAM7 Staffing risk by client.
 *
 * Clients never see any of this directly (docs/adr/0036): a client login may only raise a
 * concern (source "client") and read back what the account manager chose to share.
 */
import { z } from "zod";
import type { Tunables } from "./tunables";
import { patientSafe } from "./patient-info";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const DAY = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

// ---------------------------------------------------------------------------
// SAM1 Client health score.

/**
 * How much each part of a client's health can take off a perfect 100. Change a weight here and
 * the page, the reasons and the tests follow. Satisfaction (CLI6, docs/adr/0046) took 5 points
 * each from coverage and concerns; a client nobody has answered for loses nothing for it.
 */
export const HEALTH_WEIGHTS = {
  coverage: 25,
  concerns: 15,
  callOuts: 15,
  staffing: 15,
  timeToFill: 10,
  cancellations: 10,
  satisfaction: 10,
} as const;
export type HealthFactor = keyof typeof HEALTH_WEIGHTS;

/** Where each factor starts to cost points, and where it costs all of its weight. */
export const HEALTH_LIMITS = {
  /** Coverage points below the target: 0 costs nothing, 20 or more costs the whole weight. */
  coverageGapPoints: 20,
  /** Median hours to fill an Open Shift: 24 is fine, 72 or more costs the whole weight. */
  timeToFillHours: { ok: 24, bad: 72 },
  /** Call-outs per 100 shifts: 3 is normal, 10 or more costs the whole weight. */
  callOutRate: { ok: 3, bad: 10 },
  /** Short-notice (same or prior day) provider cancellations per 100 shifts: 2 is normal, 10 costs it all. */
  cancellationRate: { ok: 2, bad: 10 },
  /** Points per open concern and per overdue concern. */
  concernPoints: { open: 5, overdue: 10 },
  /** Points per staffing risk. */
  staffingPoints: 5,
  /** Average 1-5 satisfaction: 4.5 is fine, 2.5 or less costs the whole weight. */
  satisfaction: { ok: 4.5, bad: 2.5 },
} as const;

/** Coverage target used when a client has no coverage commitment of its own. */
export const DEFAULT_COVERAGE_TARGET = 95;

/** Green at 80 and up, amber from 60, red below. */
export const HEALTH_BANDS = { green: 80, amber: 60 } as const;

export const HEALTH_STATUSES = ["green", "amber", "red"] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];
export const HEALTH_LABELS: Record<HealthStatus, string> = { green: "Healthy", amber: "Needs a look", red: "At risk" };

export const HEALTH_FACTOR_LABELS: Record<HealthFactor, string> = {
  coverage: "Coverage against the commitment",
  concerns: "Open and overdue concerns",
  callOuts: "Call-outs",
  staffing: "Staffing risk",
  timeToFill: "Time to fill open shifts",
  cancellations: "Short-notice provider cancellations",
  satisfaction: "Client satisfaction",
};

export interface HealthInputs {
  /** Share of this month's shifts so far that had a scribe, 0..1; null = no shifts yet. */
  coverage: number | null;
  /** Coverage target in percent (the client's commitment, or DEFAULT_COVERAGE_TARGET). */
  targetPct: number;
  /** Shifts in the last 30 days (not cancelled), the base for the rates below. */
  shifts30: number;
  callOuts30: number;
  /** Provider cancellations told on the day or the day before, last 30 days. */
  shortNoticeCancellations30: number;
  medianTimeToFillHours: number | null;
  openConcerns: number;
  overdueConcerns: number;
  staffingRisks: number;
  /** Average client satisfaction 1..5, null until CLI6 collects answers. */
  satisfaction: number | null;
}

export const HealthReason = z.object({ factor: z.string(), points: z.number(), text: z.string() });
export type HealthReason = z.infer<typeof HealthReason>;

export const ClientHealth = z.object({
  score: z.number().int(),
  status: z.enum(HEALTH_STATUSES),
  /** What cost points, biggest first. Empty = nothing to worry about. */
  reasons: z.array(HealthReason),
});
export type ClientHealth = z.infer<typeof ClientHealth>;

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const scale = (value: number, ok: number, bad: number) => clamp01((value - ok) / (bad - ok));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export type HealthLimits = {
  coverageGapPoints: number;
  timeToFillHours: { ok: number; bad: number };
  callOutRate: { ok: number; bad: number };
  cancellationRate: { ok: number; bad: number };
  concernPoints: { open: number; overdue: number };
  staffingPoints: number;
  satisfaction: { ok: number; bad: number };
};
export type HealthBands = { green: number; amber: number };

/** Client health's weights, limits, bands and default target, from Settings > Clients (docs/adr/0052). */
export interface HealthConfig {
  weights: Record<HealthFactor, number>;
  limits: HealthLimits;
  bands: HealthBands;
  defaultTarget: number;
}

export const DEFAULT_HEALTH_CONFIG: HealthConfig = { weights: HEALTH_WEIGHTS, limits: HEALTH_LIMITS, bands: HEALTH_BANDS, defaultTarget: DEFAULT_COVERAGE_TARGET };

export function healthConfig(t: Tunables): HealthConfig {
  return {
    weights: {
      coverage: t["health.weight.coverage"],
      concerns: t["health.weight.concerns"],
      callOuts: t["health.weight.callOuts"],
      staffing: t["health.weight.staffing"],
      timeToFill: t["health.weight.timeToFill"],
      cancellations: t["health.weight.cancellations"],
      satisfaction: t["health.weight.satisfaction"],
    },
    limits: {
      coverageGapPoints: t["health.coverageGap"],
      timeToFillHours: { ok: t["health.fillOkHours"], bad: t["health.fillBadHours"] },
      callOutRate: { ok: t["health.callOutOk"], bad: t["health.callOutBad"] },
      cancellationRate: { ok: t["health.cancelOk"], bad: t["health.cancelBad"] },
      concernPoints: { open: t["health.concernOpen"], overdue: t["health.concernOverdue"] },
      staffingPoints: t["health.staffingEach"],
      satisfaction: { ok: t["health.satisfactionOk"], bad: t["health.satisfactionBad"] },
    },
    bands: { green: t["health.green"], amber: t["health.amber"] },
    defaultTarget: t["health.coverageTarget"],
  };
}

export function healthStatus(score: number, bands: HealthBands = HEALTH_BANDS): HealthStatus {
  return score >= bands.green ? "green" : score >= bands.amber ? "amber" : "red";
}

export function clientHealth(i: HealthInputs, weights: Record<HealthFactor, number> = HEALTH_WEIGHTS, L: HealthLimits = HEALTH_LIMITS, bands: HealthBands = HEALTH_BANDS): ClientHealth {
  const reasons: HealthReason[] = [];
  const add = (factor: HealthFactor, share: number, text: string) => {
    const points = Math.round(clamp01(share) * weights[factor] * 10) / 10;
    if (points > 0) reasons.push({ factor, points, text });
  };
  if (i.coverage !== null) {
    const pct = Math.round(i.coverage * 100);
    add("coverage", (i.targetPct - i.coverage * 100) / L.coverageGapPoints, `Coverage is ${pct}% this month against a ${i.targetPct}% target.`);
  }
  if (i.medianTimeToFillHours !== null) {
    add("timeToFill", scale(i.medianTimeToFillHours, L.timeToFillHours.ok, L.timeToFillHours.bad), `Open shifts take ${Math.round(i.medianTimeToFillHours)} hours to fill (median, last 30 days).`);
  }
  if (i.shifts30 > 0) {
    const callRate = (i.callOuts30 / i.shifts30) * 100;
    add("callOuts", scale(callRate, L.callOutRate.ok, L.callOutRate.bad), `${plural(i.callOuts30, "call-out")} in the last 30 days (${Math.round(callRate)} per 100 shifts).`);
    const cancelRate = (i.shortNoticeCancellations30 / i.shifts30) * 100;
    add(
      "cancellations",
      scale(cancelRate, L.cancellationRate.ok, L.cancellationRate.bad),
      `Providers cancelled ${plural(i.shortNoticeCancellations30, "clinic")} on the day or the day before in the last 30 days.`,
    );
  }
  if (i.openConcerns > 0) {
    const pts = i.openConcerns * L.concernPoints.open + i.overdueConcerns * L.concernPoints.overdue;
    add("concerns", pts / Math.max(1, weights.concerns), `${plural(i.openConcerns, "open concern")}${i.overdueConcerns ? `, ${i.overdueConcerns} overdue` : ""}.`);
  }
  if (i.staffingRisks > 0) add("staffing", (i.staffingRisks * L.staffingPoints) / Math.max(1, weights.staffing), `${plural(i.staffingRisks, "staffing risk")} (see Staffing risk).`);
  if (i.satisfaction !== null) add("satisfaction", scale(L.satisfaction.ok - i.satisfaction, 0, L.satisfaction.ok - L.satisfaction.bad), `Client satisfaction averages ${i.satisfaction.toFixed(1)} out of 5.`);
  reasons.sort((a, b) => b.points - a.points);
  const score = Math.max(0, Math.round(100 - reasons.reduce((s, r) => s + r.points, 0)));
  return { score, status: healthStatus(score, bands), reasons };
}

// ---------------------------------------------------------------------------
// SAM7 Staffing risk by client.

export const STAFFING_RISK_KINDS = ["one_scribe", "leaving", "trainee"] as const;
export type StaffingRiskKind = (typeof STAFFING_RISK_KINDS)[number];
export const STAFFING_RISK_LABELS: Record<StaffingRiskKind, string> = {
  one_scribe: "One scribe or none knows this provider",
  leaving: "Regular scribe leaving soon",
  trainee: "Trainee not solo yet",
};
/** How far ahead a regular Scribe's Last Day Available counts as a risk. */
export const LEAVING_WITHIN_DAYS = 60;
/** How far back working with a Provider counts as knowing them. */
export const KNOWS_PROVIDER_DAYS = 180;

export const StaffingRisk = z.object({
  kind: z.enum(STAFFING_RISK_KINDS),
  /** Provider (one_scribe, leaving) or Scribe (trainee) the risk is about. */
  provider: z.object({ id, name: z.string() }).nullable(),
  scribe: z.object({ id, name: z.string() }).nullable(),
  /** LDA for leaving; first solo day for trainee (null = not set). */
  date: isoDate.nullable(),
  text: z.string(),
});
export type StaffingRisk = z.infer<typeof StaffingRisk>;

// ---------------------------------------------------------------------------
// SAM3 Client concerns.

export const CONCERN_STATUSES = ["open", "in_progress", "resolved"] as const;
export type ConcernStatus = (typeof CONCERN_STATUSES)[number];
export const CONCERN_STATUS_LABELS: Record<ConcernStatus, string> = { open: "Open", in_progress: "Working on it", resolved: "Resolved" };
export const CONCERN_SOURCES = ["manager", "client"] as const;
/** Days to resolve a new concern when no due date is given. */
export const CONCERN_DEFAULT_DUE_DAYS = 7;

export const ConcernInput = z.object({
  title: patientSafe(z.string().trim().min(1, "Say what the concern is.").max(200)),
  details: patientSafe(z.string().trim().max(2000)).nullish(),
  raisedOn: isoDate,
  providerId: id.nullish(),
  /** The manager who owns it; defaults to whoever logs it. */
  ownerId: id.nullish(),
  dueOn: isoDate.nullish(),
});
export type ConcernInput = z.infer<typeof ConcernInput>;

export const ConcernUpdate = z.object({
  title: patientSafe(z.string().trim().min(1).max(200)).optional(),
  details: patientSafe(z.string().trim().max(2000)).nullish(),
  providerId: id.nullish(),
  ownerId: id.nullish(),
  dueOn: isoDate.nullish(),
  status: z.enum(CONCERN_STATUSES).optional(),
  /** What was done: managers only. */
  resolution: patientSafe(z.string().trim().max(2000)).nullish(),
  /** What the client sees about the resolution (CLI4); null = nothing shared. */
  sharedResolution: patientSafe(z.string().trim().max(1000)).nullish(),
});
export type ConcernUpdate = z.infer<typeof ConcernUpdate>;

/** A client login raising a concern (CLI4, workstream 5): no owner or due date, those are ours. */
export const ClientConcernInput = z.object({
  title: patientSafe(z.string().trim().min(1, "Say what the concern is.").max(200)),
  details: patientSafe(z.string().trim().max(2000)).nullish(),
  raisedOn: isoDate,
  providerId: id.nullish(),
});
export type ClientConcernInput = z.infer<typeof ClientConcernInput>;

export const ConcernView = z.object({
  id,
  clientId: id,
  title: z.string(),
  details: z.string().nullable(),
  raisedOn: isoDate,
  provider: z.object({ id, name: z.string() }).nullable(),
  owner: z.object({ id, name: z.string() }).nullable(),
  dueOn: isoDate.nullable(),
  status: z.enum(CONCERN_STATUSES),
  resolution: z.string().nullable(),
  sharedResolution: z.string().nullable(),
  resolvedOn: isoDate.nullable(),
  /** Days from raised to resolved, or open so far. */
  days: z.number().int(),
  overdue: z.boolean(),
  source: z.enum(CONCERN_SOURCES),
});
export type ConcernView = z.infer<typeof ConcernView>;

/** What a client login sees of a concern they (or a colleague) raised. */
export const ClientConcernView = z.object({
  id,
  title: z.string(),
  raisedOn: isoDate,
  status: z.enum(CONCERN_STATUSES),
  sharedResolution: z.string().nullable(),
});
export type ClientConcernView = z.infer<typeof ClientConcernView>;

export function concernOverdue(c: { status: ConcernStatus; dueOn: string | null }, today: string): boolean {
  return c.status !== "resolved" && !!c.dueOn && c.dueOn < today;
}

export function concernDays(c: { raisedOn: string; resolvedOn: string | null }, today: string): number {
  return Math.max(0, daysBetween(c.raisedOn, c.resolvedOn ?? today));
}

// ---------------------------------------------------------------------------
// SAM4 Client meeting log.

export const MEETING_KINDS = ["meeting", "call", "visit", "email"] as const;
export const MEETING_KIND_LABELS: Record<(typeof MEETING_KINDS)[number], string> = { meeting: "Meeting", call: "Call", visit: "Site visit", email: "Email" };

export const MeetingInput = z.object({
  metOn: isoDate,
  kind: z.enum(MEETING_KINDS),
  attendees: patientSafe(z.string().trim().max(500)).nullish(),
  notes: patientSafe(z.string().trim().min(1, "Add a few notes.").max(4000)),
  /** A follow-up date adds a Task for the account manager, due that day. */
  followUpOn: isoDate.nullish(),
  followUp: patientSafe(z.string().trim().max(200)).nullish(),
});
export type MeetingInput = z.infer<typeof MeetingInput>;

export const MeetingView = z.object({
  id,
  metOn: isoDate,
  kind: z.enum(MEETING_KINDS),
  attendees: z.string().nullable(),
  notes: z.string(),
  followUpOn: isoDate.nullable(),
  followUp: z.string().nullable(),
  taskId: z.string().nullable(),
  taskDone: z.boolean(),
  by: z.string().nullable(),
});
export type MeetingView = z.infer<typeof MeetingView>;

// ---------------------------------------------------------------------------
// SAM5 New provider pipeline.

export const PIPELINE_STAGES = ["requested", "hiring", "training", "live", "cancelled"] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];
export const PIPELINE_STAGE_LABELS: Record<PipelineStage, string> = {
  requested: "Requested",
  hiring: "Hiring",
  training: "Training",
  live: "Live",
  cancelled: "Cancelled",
};
/** Days in a stage before it shows as slow. */
export const PIPELINE_SLOW_DAYS: Partial<Record<PipelineStage, number>> = { requested: 7, hiring: 21, training: 14 };

export const PipelineInput = z.object({
  providerName: z.string().trim().min(1, "Name the provider, or the role if you don't know yet.").max(120),
  specialty: z.string().trim().max(80).nullish(),
  siteId: id.nullish(),
  divisionId: id.nullish(),
  wantedFrom: isoDate.nullish(),
  notes: patientSafe(z.string().trim().max(1000)).nullish(),
});
export type PipelineInput = z.infer<typeof PipelineInput>;

export const PipelineUpdate = PipelineInput.partial().extend({
  stage: z.enum(PIPELINE_STAGES).optional(),
  /** Moving to "live" links the real Provider. */
  providerId: id.nullish(),
});
export type PipelineUpdate = z.infer<typeof PipelineUpdate>;

export const PipelineView = z.object({
  id,
  clientId: id,
  providerName: z.string(),
  specialty: z.string().nullable(),
  site: z.object({ id, name: z.string() }).nullable(),
  division: z.object({ id, name: z.string() }).nullable(),
  wantedFrom: isoDate.nullable(),
  notes: z.string().nullable(),
  stage: z.enum(PIPELINE_STAGES),
  /** The date each stage was reached. */
  stageDates: z.record(z.string(), isoDate),
  daysInStage: z.number().int(),
  slow: z.boolean(),
  provider: z.object({ id, name: z.string() }).nullable(),
  source: z.enum(CONCERN_SOURCES),
});
export type PipelineView = z.infer<typeof PipelineView>;

export function pipelineSlow(stage: PipelineStage, daysInStage: number): boolean {
  const limit = PIPELINE_SLOW_DAYS[stage];
  return limit !== undefined && daysInStage > limit;
}

// ---------------------------------------------------------------------------
// SAM6 Contract and review dates. No pricing or billing fields.

export const ClientDatesInput = z.object({
  renewalOn: isoDate.nullable(),
  nextReviewOn: isoDate.nullable(),
});
export type ClientDatesInput = z.infer<typeof ClientDatesInput>;

/** Reminders go out this many days before each date. */
export const DATE_REMINDER_DAYS = [60, 14] as const;

/** The reminder due today for a date, if any: the smallest step that has been reached and not passed. */
export function dateReminderDue(date: string | null, today: string, steps: readonly number[] = DATE_REMINDER_DAYS): number | null {
  if (!date) return null;
  const left = daysBetween(today, date);
  if (left < 0) return null;
  // Smallest step first so a date set 10 days out gets the 14-day reminder, not the 60-day one.
  for (const step of steps.filter((n) => n > 0).sort((a, b) => a - b)) if (left <= step) return step;
  return null;
}

// ---------------------------------------------------------------------------
// SAM2 All-clients overview and the client page.

export const ClientMonth = z.object({
  month: z.string(),
  shifts: z.number().int(),
  covered: z.number().int(),
  coverage: z.number().nullable(),
  hours: z.number(),
});
export type ClientMonth = z.infer<typeof ClientMonth>;

export const ClientOverviewRow = z.object({
  id,
  name: z.string(),
  hoursThisMonth: z.number(),
  coverageThisMonth: z.number().nullable(),
  targetPct: z.number().int(),
  /** True when the target is the client's own coverage commitment, false for the default. */
  hasCommitment: z.boolean(),
  /** Last 6 months, oldest first, this month last (so far). */
  months: z.array(ClientMonth),
  openConcerns: z.number().int(),
  overdueConcerns: z.number().int(),
  pipelineOpen: z.number().int(),
  staffingRisks: z.number().int(),
  renewalOn: isoDate.nullable(),
  nextReviewOn: isoDate.nullable(),
  health: ClientHealth,
});
export type ClientOverviewRow = z.infer<typeof ClientOverviewRow>;

export const ClientsHealthOverview = z.object({
  month: z.string(),
  clients: z.array(ClientOverviewRow),
  weights: z.record(z.string(), z.number()),
});
export type ClientsHealthOverview = z.infer<typeof ClientsHealthOverview>;

export const ClientSuccessDetail = z.object({
  row: ClientOverviewRow,
  risks: z.array(StaffingRisk),
  concerns: z.array(ConcernView),
  meetings: z.array(MeetingView),
  pipeline: z.array(PipelineView),
  /** For the forms: this client's Providers, Sites, Divisions and the managers who can own things. */
  providers: z.array(z.object({ id, name: z.string() })),
  sites: z.array(z.object({ id, name: z.string() })),
  divisions: z.array(z.object({ id, name: z.string() })),
  owners: z.array(z.object({ id, name: z.string() })),
});
export type ClientSuccessDetail = z.infer<typeof ClientSuccessDetail>;

/** Most worrying first: red before amber before green, lowest score first, then by name. */
export function byAttention<T extends { name: string; health: ClientHealth }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.health.score - b.health.score || a.name.localeCompare(b.name));
}
