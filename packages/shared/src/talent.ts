/**
 * People, training and quality, round two (workstream 5, docs/adr/0029): hiring need calculator
 * (PEO2), chart quality scores (PEO3), provider feedback on a scribe (PEO4), trainer sign-off
 * (PEO5), trainer capacity (PEO6), skills matrix (PEO7), coaching plans (PEO8), retention by
 * hiring month (PEO9), bulk edit scribes (ADM5) and departed scribe data cleanup (ADM6).
 *
 * Pure rules shared by the API and the web app. Every free-text field is patientSafe()
 * (docs/adr/0004): audit notes, rating comments, sign-off notes and coaching goals are about the
 * Scribe's work, never a patient.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";
import { addDaysIso, addMonthsIso } from "./people";
import { WEEKDAY_SHORT } from "./schedule";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const round1 = (n: number) => Math.round(n * 10) / 10;
/** Monday of the week containing the date. */
export function mondayOfIso(day: string): string {
  const wd = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDaysIso(day, -((wd + 6) % 7));
}

// ---------------------------------------------------------------------------
// Settings (Settings > People)

export const QUALITY_SCALES = ["percent", "points"] as const;
export type QualityScale = (typeof QUALITY_SCALES)[number];
export const QUALITY_SCALE_LABELS: Record<QualityScale, string> = { percent: "Percent (0 to 100)", points: "Points (1 to 5)" };
export const scaleMax = (s: QualityScale) => (s === "percent" ? 100 : 5);
export const scaleMin = (s: QualityScale) => (s === "percent" ? 0 : 1);

/** What a trainer ticks after a Training Shift (PEO5). Editable in Settings > People. */
export const STARTER_SIGNOFF_ITEMS = [
  "Kept up with the provider",
  "Charted the visit fully (history, exam, plan)",
  "Used the site's electronic health record (EHR) without help",
  "Followed the site's workflow",
  "Ready to work this provider solo",
] as const;

export const PeopleSettings = z.object({
  /** ADM6: months after the Last Day Available before phone and personal email are removed. */
  cleanupMonths: z.number().int().min(1).max(36),
  /** PEO3 */
  qualityScale: z.enum(QUALITY_SCALES),
  /** Scores below this are flagged. Same unit as the scale. */
  qualityTarget: z.number().min(0).max(100),
  /** PEO2: weeks from a hire's start to solo, and weeks to recruit before that. */
  trainingWeeks: z.number().int().min(0).max(26),
  recruitingWeeks: z.number().int().min(0).max(26),
  /** PEO2: hours a week one scribe covers, for turning gaps into people. */
  hoursPerScribe: z.number().int().min(4).max(60),
  /** PEO5: fully signed-off Training Shifts before Solo From is suggested. */
  signoffsForSolo: z.number().int().min(1).max(20),
  signoffItems: z.array(patientSafe(z.string().trim().min(1).max(80))).min(1).max(12),
});
export type PeopleSettings = z.infer<typeof PeopleSettings>;
export const DEFAULT_PEOPLE_SETTINGS: PeopleSettings = {
  cleanupMonths: 6,
  qualityScale: "percent",
  qualityTarget: 90,
  trainingWeeks: 3,
  recruitingWeeks: 4,
  hoursPerScribe: 32,
  signoffsForSolo: 3,
  signoffItems: [...STARTER_SIGNOFF_ITEMS],
};

// ---------------------------------------------------------------------------
// PEO2 Hiring need calculator

export interface HiringPattern {
  divisionId: string | null;
  weekdays: number[];
  repeat: "weekly" | "monthly";
  everyWeeks: number;
  monthWeeks: number[];
  startTime: string;
  endTime: string;
  scribeId: string | null;
  validFrom: string;
  validUntil: string | null;
}

export interface HiringScribe {
  id: string;
  divisionIds: string[];
  lastDayAvailable: string | null;
  /** In training until this day (they add capacity from then). */
  soloFrom: string | null;
  /** On the onboarding board before solo: coming capacity even without a solo date. */
  onboarding: boolean;
}

export interface HiringInput {
  today: string;
  weeks: number;
  divisions: { id: string; name: string }[];
  patterns: HiringPattern[];
  scribes: HiringScribe[];
  /** Open one-off Shifts' hours per Division per week (Monday), on top of the regular schedules. */
  openHours?: { divisionId: string | null; weekStart: string; hours: number }[];
  settings: Pick<PeopleSettings, "trainingWeeks" | "recruitingWeeks" | "hoursPerScribe">;
}

export interface HiringWeek {
  weekStart: string;
  /** Regular hours that week. */
  demandHours: number;
  /** Hours with nobody: no regular scribe, the scribe has left, plus open one-off shifts. */
  gapHours: number;
  /** Trainees solo by then, counted against the gap. */
  traineesReady: number;
  hiresNeeded: number;
}

export interface HiringDivision {
  divisionId: string | null;
  name: string;
  weeks: HiringWeek[];
  /** Most hires needed in any week of the horizon. */
  hires: number;
  /** One line per hire: the week they must be solo, and when to make the offer. */
  plan: { n: number; soloBy: string; startBy: string; offerBy: string; late: boolean }[];
  /** Scribes leaving inside the horizon. */
  departures: number;
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m;
};

/** Average hours a week a Weekly Pattern takes (overnight shifts wrap). */
export function patternWeeklyHours(p: Pick<HiringPattern, "weekdays" | "repeat" | "everyWeeks" | "monthWeeks" | "startTime" | "endTime">): number {
  let len = minutes(p.endTime) - minutes(p.startTime);
  if (len <= 0) len += 24 * 60;
  const perDay = len / 60;
  if (p.repeat === "monthly") return (perDay * p.weekdays.length * p.monthWeeks.length * 12) / 52;
  return (perDay * p.weekdays.length) / Math.max(1, p.everyWeeks);
}

/**
 * How many Scribes each Division must hire, and by when. For each week ahead: the regular hours
 * nobody will work (no regular Scribe, or theirs has left by then) plus open one-off hours, less
 * the trainees who'll be solo by then, turned into people at hoursPerScribe. A hire needed in
 * week W must be solo by W, start trainingWeeks before, and get an offer recruitingWeeks before
 * that. Computed, never guessed (docs/adr/0020).
 */
export function hiringNeed(input: HiringInput): HiringDivision[] {
  const { settings } = input;
  const first = mondayOfIso(input.today);
  const weekStarts = Array.from({ length: input.weeks }, (_, i) => addDaysIso(first, i * 7));
  const byId = new Map(input.scribes.map((s) => [s.id, s]));
  const keys: { id: string | null; name: string }[] = [...input.divisions];
  if (input.patterns.some((p) => !p.divisionId) || (input.openHours ?? []).some((o) => !o.divisionId)) keys.push({ id: null, name: "No division" });
  return keys.map(({ id, name }) => {
    const pats = input.patterns.filter((p) => p.divisionId === id);
    const pool = input.scribes.filter((s) => (id ? s.divisionIds.includes(id) : !s.divisionIds.length));
    const weeks = weekStarts.map((w) => {
      const weekEnd = addDaysIso(w, 6);
      let demand = 0;
      let gap = 0;
      for (const p of pats) {
        if (p.validFrom > weekEnd || (p.validUntil && p.validUntil < w)) continue;
        const h = patternWeeklyHours(p);
        demand += h;
        const s = p.scribeId ? byId.get(p.scribeId) : undefined;
        if (!s || (s.lastDayAvailable && s.lastDayAvailable < w)) gap += h;
      }
      gap += (input.openHours ?? []).filter((o) => o.divisionId === id && o.weekStart === w).reduce((n, o) => n + o.hours, 0);
      const ready = pool.filter((s) => (s.soloFrom ? s.soloFrom > input.today && s.soloFrom <= weekEnd : s.onboarding) && !(s.lastDayAvailable && s.lastDayAvailable < w)).length;
      const hires = Math.max(0, Math.ceil(round1(gap / settings.hoursPerScribe - ready)));
      return { weekStart: w, demandHours: round1(demand), gapHours: round1(gap), traineesReady: ready, hiresNeeded: hires };
    });
    const hires = Math.max(0, ...weeks.map((w) => w.hiresNeeded));
    const plan = Array.from({ length: hires }, (_, i) => {
      const soloBy = weeks.find((w) => w.hiresNeeded >= i + 1)!.weekStart;
      const startBy = addDaysIso(soloBy, -7 * settings.trainingWeeks);
      const offerBy = addDaysIso(startBy, -7 * settings.recruitingWeeks);
      return { n: i + 1, soloBy, startBy, offerBy, late: offerBy < input.today };
    });
    const departures = pool.filter((s) => s.lastDayAvailable && s.lastDayAvailable >= input.today && s.lastDayAvailable <= addDaysIso(first, input.weeks * 7)).length;
    return { divisionId: id, name, weeks, hires, plan, departures };
  });
}

// ---------------------------------------------------------------------------
// PEO3 Chart quality scores. A Chart Audit is a QAA Eval: charts reviewed, deficiencies found and
// an optional score. The Monthly Review counts them per Division (Ale, 2026-12-17).

export const QAA_CATEGORIES = ["completeness", "tjc", "professionalism"] as const;
export type QaaCategory = (typeof QAA_CATEGORIES)[number];
export const QAA_CATEGORY_LABELS: Record<QaaCategory, string> = {
  completeness: "Charting Completeness",
  tjc: "TJC Compliance",
  professionalism: "Professionalism",
};
/** The 22 things a QAA Eval counts, from the team's QA Evaluations sheet (Ale, 2026-12-17). Ids never change. */
export const QAA_ITEMS: readonly { id: string; n: number; category: QaaCategory; label: string }[] = [
  ["incomplete_history", "Charts with an incomplete patient history (HPI/ROS/PMSFHx)"],
  ["incomplete_exam", "Charts with an incomplete physical exam"],
  ["missing_results", "Charts missing lab, EKG or imaging data (if applicable)"],
  ["missing_culture", "Charts with missing culture results (if applicable)"],
  ["missing_procedure", "Charts missing procedure documentation (if applicable)"],
  ["missing_mcc_cc", "Charts missing documentation for an MCC/CC"],
  ["incomplete_problem_list", "Charts with an incomplete problem list or missing diagnosis"],
  ["missing_problem_update", "Charts missing an update to a problem (resolved, worsening, change in tx)"],
  ["missing_discharge", "Charts with missing PPx and/or discharge planning documentation"],
  ["missing_quality_measures", "Charts with missing Quality Measures (if applicable)"],
  ["missing_scribe_attestation", "Charts missing scribe attestation"],
  ["missing_provider_attestation", "Charts missing provider attestation"],
  ["bad_authentication", "Instances of authentication occurring inappropriately"],
  ["do_not_use_abbreviations", "Charts with Do Not Use abbreviations"],
  ["another_login", "Instances of another person's login"],
  ["order_entry", "Instances of scribe performing order entry"],
  ["scope_breach", "Breaches of scope"],
  ["hipaa_breach", "Breaches of HIPAA"],
  ["spelling_grammar", "Charts with spelling/grammar errors"],
  ["tardy_no_show", "Instances of tardiness or no show"],
  ["improper_uniform", "Improper uniform"],
  ["discourteous", "Instances of discourteous behavior"],
].map(([id, label], i) => ({ id: id!, n: i + 1, label: label!, category: i < 10 ? "completeness" : i < 18 ? "tjc" : "professionalism" }));
const QAA_IDS = new Set(QAA_ITEMS.map((i) => i.id));
/** Infraction counts by QAA item id; missing = 0. */
export const QaaCounts = z
  .record(z.string(), z.number().int().min(0).max(500))
  .refine((r) => Object.keys(r).every((k) => QAA_IDS.has(k)), "Unknown QAA item.");
export type QaaCounts = z.infer<typeof QaaCounts>;
export const qaaTotal = (counts: QaaCounts) => Object.values(counts).reduce((n, x) => n + x, 0);
export const qaaByCategory = (counts: QaaCounts): Record<QaaCategory, number> => {
  const out = { completeness: 0, tjc: 0, professionalism: 0 };
  for (const i of QAA_ITEMS) out[i.category] += counts[i.id] ?? 0;
  return out;
};

export const ChartAuditInput = z.object({
  scribeId: z.string().min(1),
  auditedOn: isoDate,
  /** Optional: 0-100 (percent) or 1-5 (points), per Settings > People. */
  score: z.number().min(0).max(100).nullable().optional(),
  /** Charts reviewed in this QAA Eval. */
  charts: z.number().int().min(1).max(500),
  /** Infractions ticked per QAA item; their total is the eval's deficiencies (0 = none). */
  counts: QaaCounts.default({}),
  providerId: z.string().min(1).nullable().optional(),
  note: patientSafe(z.string().trim().max(280)).optional(),
});
export type ChartAuditInput = z.infer<typeof ChartAuditInput>;

export function validScore(score: number, scale: QualityScale): boolean {
  return score >= scaleMin(scale) && score <= scaleMax(scale) && (scale === "percent" || Number.isInteger(score));
}

export interface ChartAuditView {
  id: string;
  scribeId: string;
  auditedOn: string;
  score: number | null;
  charts: number | null;
  counts: QaaCounts;
  /** Total infractions. */
  deficiencies: number;
  providerId: string | null;
  providerName: string | null;
  note: string | null;
  auditorName: string;
}

export interface QualitySummary {
  count: number;
  /** Average of audits in the last 90 days, or of the last 3 when none are that recent. */
  average: number | null;
  latest: number | null;
  latestOn: string | null;
  /** Average of the last 3 against the 3 before them. */
  trend: "up" | "down" | "flat" | null;
  belowTarget: boolean;
}

export function qualitySummary(all: { auditedOn: string; score: number | null }[], target: number, today: string): QualitySummary {
  const audits = all.filter((a): a is { auditedOn: string; score: number } => a.score !== null);
  const sorted = [...audits].sort((a, b) => b.auditedOn.localeCompare(a.auditedOn));
  if (!sorted.length) return { count: 0, average: null, latest: null, latestOn: null, trend: null, belowTarget: false };
  const avg = (xs: { score: number }[]) => xs.reduce((n, x) => n + x.score, 0) / xs.length;
  const recent = sorted.filter((a) => daysBetween(a.auditedOn, today) <= 90);
  const average = round1(avg(recent.length ? recent : sorted.slice(0, 3)));
  let trend: QualitySummary["trend"] = null;
  if (sorted.length >= 4) {
    const now = avg(sorted.slice(0, 3));
    const before = avg(sorted.slice(3, 6));
    const tol = target > 5 ? 2 : 0.2;
    trend = now > before + tol ? "up" : now < before - tol ? "down" : "flat";
  }
  return { count: sorted.length, average, latest: sorted[0]!.score, latestOn: sorted[0]!.auditedOn, trend, belowTarget: average < target };
}

export interface QualityRow extends QualitySummary {
  scribeId: string;
  name: string;
  /** Provider ratings (PEO4) in the last 90 days. */
  providerRating: number | null;
  providerRatings: number;
}

// ---------------------------------------------------------------------------
// PEO4 Provider feedback on a scribe (from the provider's read-only link page)

export const ScribeRatingInput = z.object({
  /** The scribe's position in the list the link page showed (no Scribe ids leave Roster). */
  ref: z.string().min(1).max(80),
  rating: z.number().int().min(1).max(5),
  comment: patientSafe(z.string().trim().max(300)).optional(),
});
export type ScribeRatingInput = z.infer<typeof ScribeRatingInput>;

/** The week a rating is for: Monday "YYYY-MM-DD". One rating per provider, scribe and week. */
export const ratingWeek = (day: string) => mondayOfIso(day);

export interface PublicRateable {
  /** Opaque: an HMAC of the scribe id, so the page never carries Roster ids. */
  ref: string;
  /** First name only, like the schedule. */
  firstName: string;
  shifts: number;
  /** This week's rating if the provider already gave one (they can change it). */
  rating: number | null;
}

export interface ProviderRatingView {
  id: string;
  providerName: string;
  week: string;
  rating: number;
  comment: string | null;
}

// ---------------------------------------------------------------------------
// PEO5 Trainer sign-off

export const SignoffInput = z.object({
  /** Index in Settings' sign-off items to ticked. */
  checked: z.array(z.number().int().min(0).max(19)).max(20),
  note: patientSafe(z.string().trim().max(500)).optional(),
});
export type SignoffInput = z.infer<typeof SignoffInput>;

export interface SignoffView {
  shiftId: string;
  traineeScribeId: string;
  traineeName: string;
  trainerScribeId: string;
  trainerName: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  providerName: string;
  siteName: string;
  /** Items as they were when signed (Settings may change later). */
  items: { label: string; checked: boolean }[];
  note: string | null;
  signedAt: string | null;
  signedByName: string | null;
}

export const signoffComplete = (items: { checked: boolean }[]) => items.length > 0 && items.every((i) => i.checked);

/**
 * Solo From suggestion: once `needed` Training Shifts are fully signed off (every item ticked),
 * suggest the day after the last of them. Null when not there yet, or a Solo From already
 * passed.
 */
export function suggestSoloFrom(signoffs: { workDate: string; items: { checked: boolean }[]; signedAt: string | null }[], needed: number, current: string | null, today: string): string | null {
  if (current && current <= today) return null;
  const full = signoffs.filter((s) => s.signedAt && signoffComplete(s.items)).sort((a, b) => a.workDate.localeCompare(b.workDate));
  if (full.length < needed) return null;
  const suggestion = addDaysIso(full[full.length - 1]!.workDate, 1);
  const s = suggestion < today ? today : suggestion;
  return current === s ? null : s;
}

export interface TraineeSignoffSummary {
  scribeId: string;
  name: string;
  soloFrom: string | null;
  signed: number;
  complete: number;
  waiting: number;
  needed: number;
  suggestedSoloFrom: string | null;
}

// ---------------------------------------------------------------------------
// PEO6 Trainer capacity

export const TrainerInput = z.object({
  scribeId: z.string().min(1),
  maxTrainees: z.number().int().min(1).max(10),
  /** Weekdays they can train, 0 = Sunday. Empty = any day. */
  days: z.array(z.number().int().min(0).max(6)).max(7),
  note: patientSafe(z.string().trim().max(200)).optional(),
});
export type TrainerInput = z.infer<typeof TrainerInput>;

export interface TrainerView {
  scribeId: string;
  name: string;
  maxTrainees: number;
  days: number[];
  note: string | null;
  /** Distinct trainees with a Training Shift with them from today on. */
  currentTrainees: number;
  /** Training Shifts with them in the next 14 days. */
  upcomingShifts: number;
  full: boolean;
}

export type TrainerFit = { ok: true } | { ok: false; reason: string };

/** Whether a trainer can take this trainee on these days. Warnings only: a manager may go ahead. */
export function trainerFit(t: Pick<TrainerView, "maxTrainees" | "days"> & { traineeIds: string[] }, traineeId: string, weekdays: number[]): TrainerFit {
  const reasons: string[] = [];
  if (!t.traineeIds.includes(traineeId) && t.traineeIds.length >= t.maxTrainees) reasons.push(`already training ${t.traineeIds.length} of ${t.maxTrainees}`);
  const off = t.days.length ? [...new Set(weekdays)].filter((d) => !t.days.includes(d)) : [];
  if (off.length) reasons.push(`doesn't train on ${off.map((d) => WEEKDAY_SHORT[d]).join(", ")}`);
  return reasons.length ? { ok: false, reason: reasons.join("; ") } : { ok: true };
}


// ---------------------------------------------------------------------------
// PEO7 Skills matrix

export type MatrixState = "worked" | "trained" | "preferred" | "avoid" | "never";
export const MATRIX_STATE_LABELS: Record<MatrixState, string> = {
  worked: "Worked recently",
  trained: "Trained",
  preferred: "Preferred",
  avoid: "Provider asked to avoid",
  never: "Never worked",
};

export interface MatrixCellFacts {
  trained?: boolean;
  /** The Scribe prefers this Site, or the Provider prefers this Scribe. */
  preferred?: boolean;
  avoid?: boolean;
  /** Shifts worked in the last 90 days. */
  recent: number;
  /** Shifts coming up in the next 28 days. */
  upcoming: number;
}

/** One state per cell for the grid's colour, strongest first; the tooltip shows the facts. */
export function matrixState(f: MatrixCellFacts): MatrixState {
  if (f.avoid) return "avoid";
  if (f.recent > 0) return "worked";
  if (f.trained) return "trained";
  if (f.preferred) return "preferred";
  return "never";
}

export interface SkillsMatrix {
  kind: "sites" | "providers";
  columns: { id: string; name: string }[];
  rows: { scribeId: string; name: string; cells: Record<string, MatrixCellFacts> }[];
}

// ---------------------------------------------------------------------------
// PEO8 Coaching plans

export const COACHING_STATUSES = ["open", "met", "dropped"] as const;
export type CoachingStatus = (typeof COACHING_STATUSES)[number];
export const COACHING_STATUS_LABELS: Record<CoachingStatus, string> = { open: "Open", met: "Met", dropped: "Dropped" };

export const CoachingGoalInput = z.object({
  scribeId: z.string().min(1),
  goal: patientSafe(z.string().trim().min(1).max(200)),
  followUpOn: isoDate,
});
export const CoachingUpdateInput = z.object({
  goal: patientSafe(z.string().trim().min(1).max(200)).optional(),
  followUpOn: isoDate.optional(),
  status: z.enum(COACHING_STATUSES).optional(),
  outcome: patientSafe(z.string().trim().max(500)).optional(),
});
export type CoachingGoalInput = z.infer<typeof CoachingGoalInput>;
export type CoachingUpdateInput = z.infer<typeof CoachingUpdateInput>;

export interface CoachingGoalView {
  id: string;
  scribeId: string;
  scribeName: string;
  goal: string;
  followUpOn: string;
  status: CoachingStatus;
  outcome: string | null;
  ownerName: string;
  createdAt: string;
  closedAt: string | null;
  due: "overdue" | "today" | "soon" | "later" | null;
}

export function coachingDue(followUpOn: string, status: CoachingStatus, today: string): CoachingGoalView["due"] {
  if (status !== "open") return null;
  if (followUpOn < today) return "overdue";
  if (followUpOn === today) return "today";
  return daysBetween(today, followUpOn) <= 7 ? "soon" : "later";
}

// ---------------------------------------------------------------------------
// PEO9 Retention by hiring month

export interface CohortHire {
  scribeId: string;
  startDate: string;
  /** Last Day Available once it has passed, or the day they were made inactive if known. */
  leftOn: string | null;
  /** Inactive with no date: counted as gone before any milestone that has passed. */
  inactive: boolean;
  trainerName: string | null;
  siteName: string | null;
}

export interface CohortRow {
  key: string;
  label: string;
  hires: number;
  /** Hires whose 90 (180) days have passed, and how many of them stayed. */
  eligible90: number;
  kept90: number;
  eligible180: number;
  kept180: number;
  rate90: number | null;
  rate180: number | null;
}

function cohortRow(key: string, label: string, hires: CohortHire[], today: string): CohortRow {
  const at = (days: number) => {
    let eligible = 0;
    let kept = 0;
    for (const h of hires) {
      const milestone = addDaysIso(h.startDate, days);
      if (milestone > today) continue;
      eligible += 1;
      if (h.leftOn ? h.leftOn >= milestone : !h.inactive) kept += 1;
    }
    return { eligible, kept, rate: eligible ? Math.round((kept / eligible) * 100) : null };
  };
  const d90 = at(90);
  const d180 = at(180);
  return { key, label, hires: hires.length, eligible90: d90.eligible, kept90: d90.kept, eligible180: d180.eligible, kept180: d180.kept, rate90: d90.rate, rate180: d180.rate };
}

const MONTH_LABEL = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** 90- and 180-day retention of each month's hires, and the same grouped by trainer and by Site. */
export function retentionCohorts(hires: CohortHire[], today: string, months = 18): { byMonth: CohortRow[]; byTrainer: CohortRow[]; bySite: CohortRow[] } {
  const from = addMonthsIso(`${today.slice(0, 7)}-01`, -(months - 1));
  const inRange = hires.filter((h) => h.startDate >= from && h.startDate <= today);
  const group = (keyOf: (h: CohortHire) => string | null, labelOf: (k: string) => string, sort: (a: CohortRow, b: CohortRow) => number) => {
    const m = new Map<string, CohortHire[]>();
    for (const h of inRange) {
      const k = keyOf(h) ?? "";
      m.set(k, [...(m.get(k) ?? []), h]);
    }
    return [...m.entries()].map(([k, hs]) => cohortRow(k, k ? labelOf(k) : "Not recorded", hs, today)).sort(sort);
  };
  return {
    byMonth: group((h) => h.startDate.slice(0, 7), MONTH_LABEL, (a, b) => b.key.localeCompare(a.key)),
    byTrainer: group((h) => h.trainerName, (k) => k, (a, b) => b.hires - a.hires || a.label.localeCompare(b.label)),
    bySite: group((h) => h.siteName, (k) => k, (a, b) => b.hires - a.hires || a.label.localeCompare(b.label)),
  };
}

// ---------------------------------------------------------------------------
// ADM5 Bulk edit scribes

export const BULK_STATUSES = ["active", "inactive", "probation_on", "probation_off"] as const;
export type BulkStatus = (typeof BULK_STATUSES)[number];
export const BULK_STATUS_LABELS: Record<BulkStatus, string> = {
  active: "Active",
  inactive: "Inactive",
  probation_on: "On probation",
  probation_off: "Off probation",
};

export const BulkScribeEdit = z
  .object({
    scribeIds: z.array(z.string().min(1)).min(1).max(200),
    /** Senior roles only (docs/adr/0023). */
    addDivisionId: z.string().min(1).optional(),
    removeDivisionId: z.string().min(1).optional(),
    addSkill: z.string().trim().min(1).max(40).optional(),
    removeSkill: z.string().trim().min(1).max(40).optional(),
    status: z.enum(BULK_STATUSES).optional(),
  })
  .refine((b) => b.addDivisionId || b.removeDivisionId || b.addSkill || b.removeSkill || b.status, { message: "Choose a change." });
export type BulkScribeEdit = z.infer<typeof BulkScribeEdit>;

export interface BulkResult {
  changed: number;
  /** Scribes left alone because the user may not edit them (other Divisions). */
  skipped: { scribeId: string; name: string }[];
}

// ---------------------------------------------------------------------------
// ADM6 Departed scribe data cleanup

/** The personal fields removed; the work record (shifts, hours, attendance) stays. */
export const CLEANUP_FIELDS = ["phone", "personalEmail"] as const;
export const CLEANUP_FIELD_LABELS: Record<(typeof CLEANUP_FIELDS)[number], string> = { phone: "Phone", personalEmail: "Personal email" };

/** The day a departed Scribe's personal details go: cleanupMonths after the Last Day Available. */
export const cleanupOn = (lastDayAvailable: string, months: number) => addMonthsIso(lastDayAvailable, months);

export function cleanupDue(s: { lastDayAvailable: string | null; phone: string | null; personalEmail: string | null; active: boolean }, months: number, today: string): boolean {
  if (!s.lastDayAvailable || s.lastDayAvailable >= today) return false;
  if (!s.phone && !s.personalEmail) return false;
  return cleanupOn(s.lastDayAvailable, months) <= today;
}

export interface CleanupPreview {
  months: number;
  /** Due now (the nightly job removes them). */
  due: { scribeId: string; name: string; lastDayAvailable: string; fields: string[] }[];
  /** Coming up in the next 60 days. */
  upcoming: { scribeId: string; name: string; lastDayAvailable: string; on: string }[];
  done: { scribeId: string; name: string; removedAt: string }[];
}

// ---------------------------------------------------------------------------
// Monthly Review: the staffing and QAA numbers each Division reviews every month (Ale, 2026-12-17)

export const MONTHLY_METRICS = [
  { key: "shifts", group: "Staffing", label: "Number of shifts per month" },
  { key: "openShifts", group: "Staffing", label: "Total number of open shifts" },
  { key: "coveragePct", group: "Staffing", label: "% scribe coverage" },
  { key: "trained", group: "Staffing", label: "# fully trained scribes on staff" },
  { key: "inTraining", group: "Staffing", label: "# scribes currently in training" },
  { key: "leaving", group: "Staffing", label: "# upcoming resignation(s)/termination(s) in next 30 days" },
  { key: "chartsReviewed", group: "QAA Evals", label: "Total number of charts reviewed during QAA Evals" },
  { key: "scribesEvaluated", group: "QAA Evals", label: "Number of scribes who received a QAA Eval" },
  { key: "scribesWithDeficiencies", group: "QAA Evals", label: "# scribes had deficiencies/demerits" },
] as const;
export type MonthlyMetricKey = (typeof MONTHLY_METRICS)[number]["key"];
export type MonthlyNumbers = Record<MonthlyMetricKey, number | null>;

export interface MonthlyReviewColumn {
  /** Division id, "none" for Providers and Scribes with no Division, or "total". */
  id: string;
  name: string;
  values: MonthlyNumbers;
  /** QAA infractions found this month, by category. */
  infractions: Record<QaaCategory, number>;
}
export interface MonthlyReview {
  month: string;
  /** The day staff and the next 30 days are counted from: the month's last day, or today in the current month. */
  asOf: string;
  columns: MonthlyReviewColumn[];
}

export interface MonthlyReviewInput {
  month: string;
  today: string;
  divisions: { id: string; name: string }[];
  /** Shifts that start in the month (local date), with their Provider's Division. */
  shifts: { divisionId: string | null; status: "assigned" | "open" | "cancelled" }[];
  scribes: { id: string; divisionIds: string[]; active: boolean; startDate: string | null; soloFrom: string | null; lastDayAvailable: string | null }[];
  evals: { scribeId: string; auditedOn: string; charts: number | null; counts: QaaCounts }[];
}

const lastDayOfMonth = (ym: string) => addDaysIso(addMonthsIso(`${ym}-01`, 1), -1);

export function monthlyReview(input: MonthlyReviewInput): MonthlyReview {
  const first = `${input.month}-01`;
  const last = lastDayOfMonth(input.month);
  const asOf = input.today < first ? first : input.today > last ? last : input.today;
  const horizon = addDaysIso(asOf, 30);
  const onStaff = (s: MonthlyReviewInput["scribes"][number]) =>
    (!s.startDate || s.startDate <= asOf) && (s.lastDayAvailable ? s.lastDayAvailable >= asOf : s.active);
  const evals = input.evals.filter((e) => e.auditedOn >= first && e.auditedOn <= last);

  const column = (id: string, name: string, inCol: (divisionIds: (string | null)[]) => boolean): MonthlyReviewColumn => {
    const shifts = input.shifts.filter((s) => s.status !== "cancelled" && inCol([s.divisionId]));
    const open = shifts.filter((s) => s.status === "open").length;
    const people = input.scribes.filter((s) => inCol(s.divisionIds.length ? s.divisionIds : [null]));
    const ids = new Set(people.map((p) => p.id));
    const staff = people.filter(onStaff);
    const mine = evals.filter((e) => ids.has(e.scribeId));
    const infractions = { completeness: 0, tjc: 0, professionalism: 0 };
    for (const e of mine) for (const [k, v] of Object.entries(qaaByCategory(e.counts))) infractions[k as QaaCategory] += v;
    return {
      id,
      name,
      infractions,
      values: {
        shifts: shifts.length,
        openShifts: open,
        coveragePct: shifts.length ? Math.round(((shifts.length - open) / shifts.length) * 1000) / 10 : null,
        trained: staff.filter((s) => !s.soloFrom || s.soloFrom <= asOf).length,
        inTraining: staff.filter((s) => s.soloFrom && s.soloFrom > asOf).length,
        leaving: people.filter((s) => s.lastDayAvailable && s.lastDayAvailable > asOf && s.lastDayAvailable <= horizon).length,
        chartsReviewed: mine.reduce((n, e) => n + (e.charts ?? 0), 0),
        scribesEvaluated: new Set(mine.map((e) => e.scribeId)).size,
        scribesWithDeficiencies: new Set(mine.filter((e) => qaaTotal(e.counts) > 0).map((e) => e.scribeId)).size,
      },
    };
  };

  const columns = input.divisions.map((d) => column(d.id, d.name, (ids) => ids.includes(d.id)));
  const none = column("none", "No division", (ids) => ids.includes(null));
  if (none.values.shifts || none.values.trained || none.values.inTraining || none.values.scribesEvaluated) columns.push(none);
  const visible = new Set(columns.map((c) => c.id));
  if (input.divisions.length > 1 || visible.has("none")) columns.push(column("total", "Total", (ids) => ids.some((x) => visible.has(x ?? "none"))));
  return { month: input.month, asOf, columns };
}

export interface ReviewTable {
  columns: string[];
  rows: string[][];
}

/** The review as a table to download: one row per metric, one column per Division. */
export function monthlyReviewTable(r: MonthlyReview): ReviewTable {
  const rows: string[][] = [];
  for (const m of MONTHLY_METRICS) rows.push([m.label, ...r.columns.map((c) => (c.values[m.key] === null ? "" : String(c.values[m.key])))]);
  for (const k of QAA_CATEGORIES) rows.push([`${QAA_CATEGORY_LABELS[k]} infractions`, ...r.columns.map((c) => String(c.infractions[k]))]);
  return { columns: ["Metric", ...r.columns.map((c) => c.name)], rows };
}

// ---------------------------------------------------------------------------
// Weekly Review: the staffing numbers each Division reviews every week (Ale, 2026-12-17)

export const WEEKLY_METRICS = [
  { key: "expectedAll", label: "# of shifts expected to staff if every provider in division was assigned complete coverage" },
  { key: "expectedAssigned", label: "# of shifts expected to fill based only on providers with current scribe assignments" },
  { key: "worked", label: "# of shifts actually worked this week (taking into consideration scribe requests off, no shows, etc)" },
  { key: "staffingPct", label: "Staffing Percentage (based on all providers in division)" },
  { key: "openNextWeek", label: "Open shifts next week" },
  { key: "trained", label: "Fully Trained Scribes" },
  { key: "inTraining", label: "In training" },
  { key: "needToHire", label: "Need to Hire" },
] as const;
export type WeeklyMetricKey = (typeof WEEKLY_METRICS)[number]["key"];

export interface OpenProviderLine {
  providerId: string;
  name: string;
  /** Local dates of this week's open Shifts. */
  dates: string[];
}
export interface WeeklyReviewColumn {
  id: string;
  name: string;
  values: Record<WeeklyMetricKey, number | null>;
  /** Providers with open Shifts this week. */
  openProviders: OpenProviderLine[];
  /** Providers with open Shifts next week. */
  openNext: OpenProviderLine[];
}
export interface WeeklyReview {
  weekStart: string;
  weekEnd: string;
  columns: WeeklyReviewColumn[];
}

export interface WeeklyShift {
  providerId: string;
  divisionId: string | null;
  date: string;
  status: "assigned" | "open" | "cancelled";
  noShow: boolean;
}
export interface WeeklyReviewInput {
  weekStart: string;
  today: string;
  divisions: { id: string; name: string }[];
  providers: { id: string; name: string }[];
  /** Shifts of this week and next week (not drafts). */
  shifts: WeeklyShift[];
  /** Providers with a Weekly Pattern that has a regular Scribe during this week. */
  providersWithScribe: string[];
  scribes: MonthlyReviewInput["scribes"];
  /** Hires needed per Division from the hiring planner (PEO2); "none" for no Division. */
  needToHire: Record<string, number>;
}

export function weeklyReview(input: WeeklyReviewInput): WeeklyReview {
  const weekStart = mondayOfIso(input.weekStart);
  const weekEnd = addDaysIso(weekStart, 6);
  const nextEnd = addDaysIso(weekStart, 13);
  const asOf = input.today < weekStart ? weekStart : input.today > weekEnd ? weekEnd : input.today;
  const names = new Map(input.providers.map((p) => [p.id, p.name]));
  const withScribe = new Set(input.providersWithScribe);
  const live = input.shifts.filter((s) => s.status !== "cancelled");
  const thisWeek = live.filter((s) => s.date >= weekStart && s.date <= weekEnd);
  const nextWeek = live.filter((s) => s.date > weekEnd && s.date <= nextEnd);
  const onStaff = (s: MonthlyReviewInput["scribes"][number]) =>
    (!s.startDate || s.startDate <= asOf) && (s.lastDayAvailable ? s.lastDayAvailable >= asOf : s.active);
  const lines = (xs: WeeklyShift[]): OpenProviderLine[] => {
    const by = new Map<string, string[]>();
    for (const s of xs.filter((x) => x.status === "open")) by.set(s.providerId, [...(by.get(s.providerId) ?? []), s.date]);
    return [...by]
      .map(([providerId, dates]) => ({ providerId, name: names.get(providerId) ?? "Provider", dates: dates.sort() }))
      .sort((a, b) => b.dates.length - a.dates.length || a.name.localeCompare(b.name));
  };

  const column = (id: string, name: string, inCol: (ids: (string | null)[]) => boolean, hires: number): WeeklyReviewColumn => {
    const week = thisWeek.filter((s) => inCol([s.divisionId]));
    const next = nextWeek.filter((s) => inCol([s.divisionId]));
    const staff = input.scribes.filter((s) => inCol(s.divisionIds.length ? s.divisionIds : [null])).filter(onStaff);
    const worked = week.filter((s) => s.status === "assigned" && !s.noShow).length;
    return {
      id,
      name,
      openProviders: lines(week),
      openNext: lines(next),
      values: {
        expectedAll: week.length,
        expectedAssigned: week.filter((s) => withScribe.has(s.providerId)).length,
        worked,
        staffingPct: week.length ? Math.round((worked / week.length) * 1000) / 10 : null,
        openNextWeek: next.filter((s) => s.status === "open").length,
        trained: staff.filter((s) => !s.soloFrom || s.soloFrom <= asOf).length,
        inTraining: staff.filter((s) => s.soloFrom && s.soloFrom > asOf).length,
        needToHire: hires,
      },
    };
  };

  const columns = input.divisions.map((d) => column(d.id, d.name, (ids) => ids.includes(d.id), input.needToHire[d.id] ?? 0));
  const none = column("none", "No division", (ids) => ids.includes(null), input.needToHire.none ?? 0);
  if (none.values.expectedAll || none.values.openNextWeek || none.values.trained || none.values.inTraining) columns.push(none);
  const visible = new Set(columns.map((c) => c.id));
  if (columns.length > 1) {
    const hires = columns.reduce((n, c) => n + (c.values.needToHire ?? 0), 0);
    columns.push(column("total", "Total", (ids) => ids.some((x) => visible.has(x ?? "none")), hires));
  }
  return { weekStart, weekEnd, columns };
}

/** The weekly review as a table to download: one row per metric, then open Shift details. */
export function weeklyReviewTable(r: WeeklyReview): ReviewTable {
  const detail = (ls: OpenProviderLine[]) => ls.map((l) => `${l.name} (${l.dates.length})`).join("; ");
  const rows: string[][] = [];
  for (const m of WEEKLY_METRICS) rows.push([m.label, ...r.columns.map((c) => (c.values[m.key] === null ? "" : String(c.values[m.key])))]);
  rows.push(["Details of providers with open shifts this week", ...r.columns.map((c) => detail(c.openProviders))]);
  rows.push(["Providers with open shifts next week", ...r.columns.map((c) => detail(c.openNext))]);
  return { columns: ["Metric", ...r.columns.map((c) => c.name)], rows };
}
