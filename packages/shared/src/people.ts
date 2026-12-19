/**
 * People tools (workstream 7, docs/adr/0019): training schedule, onboarding pipeline,
 * requirement expiry, offboarding, manager notes, skills, retention risk and probation
 * reviews; and provider tools: onboarding checklist, satisfaction pulse and read-only link.
 * Requirements are names and dates only, never health details (docs/adr/0004).
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
export const addDaysIso = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
export function addMonthsIso(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Skills and specialty tags (PEO6)

export const SkillTags = z.array(z.string().trim().min(1).max(40)).max(20);
/** Suggestions shown when tagging; any tag may be typed. Spanish lives in languages (ADR 0014). */
export const SUGGESTED_SKILLS = ["ED", "Ortho", "Cardiology", "Primary care", "Urgent care", "Pediatrics", "Telehealth", "Trainer"] as const;

/** Tags a Provider needs that a Scribe doesn't have (case-insensitive). */
export function missingSkills(needed: readonly string[], has: readonly string[]): string[] {
  const mine = new Set(has.map((s) => s.toLowerCase()));
  return needed.filter((s) => !mine.has(s.toLowerCase()));
}

// ---------------------------------------------------------------------------
// Onboarding pipeline (PEO2)

export const ONBOARDING_STAGES = ["offer", "paperwork", "training", "shadowing", "solo"] as const;
export const OnboardingStage = z.enum(ONBOARDING_STAGES);
export type OnboardingStage = z.infer<typeof OnboardingStage>;
export const ONBOARDING_STAGE_LABELS: Record<OnboardingStage, string> = {
  offer: "Offer accepted",
  paperwork: "Paperwork and badge",
  training: "Training",
  shadowing: "Shadowing",
  solo: "Solo",
};

export interface OnboardingCard {
  scribeId: string;
  name: string;
  stage: OnboardingStage;
  since: string | null;
  daysInStage: number | null;
  stalled: boolean;
  startDate: string | null;
  soloFrom: string | null;
  shadowShifts: number;
  /** Requirements missing or expired. */
  requirementsDue: number;
}

export function isStalled(stage: OnboardingStage, since: string | null, today: string, stalledDays: number): boolean {
  if (stage === "solo" || !since) return false;
  return daysBetween(since.slice(0, 10), today) > stalledDays;
}

export const OnboardingMoveInput = z.object({ stage: OnboardingStage.nullable() });

// ---------------------------------------------------------------------------
// Requirement expiry (PEO3)

const requirementTypeFields = {
  name: patientSafe(z.string().trim().min(1).max(60)),
  /** Months until it must be renewed; null = never expires (e.g. a background check). */
  renewalMonths: z.number().int().min(1).max(120).nullable(),
  /** Warning days: reminders start this many days before it expires. */
  remindDaysBefore: z.number().int().min(1).max(180),
  /** Must be done before a Scribe starts (shows on the onboarding board). */
  requiredForStart: z.boolean(),
  /** A worker's own entry needs a document (photo or PDF) attached (docs/adr/0058). */
  uploadRequired: z.boolean(),
  /** Who may enter it: false = managers only; true = the worker too, in the portal, counted once a manager approves. */
  workerMayAdd: z.boolean(),
};

/** A Credential Type (was "Requirement Type"). Creating one: the two newer switches default off, as before. */
export const RequirementTypeInput = z.object({
  ...requirementTypeFields,
  uploadRequired: requirementTypeFields.uploadRequired.default(false),
  workerMayAdd: requirementTypeFields.workerMayAdd.default(false),
});
export type RequirementTypeInput = z.infer<typeof RequirementTypeInput>;
/** Editing one: only the fields sent change (no defaults, so a rename never resets a switch). */
export const RequirementTypePatch = z.object(requirementTypeFields).partial();
export type RequirementTypePatch = z.infer<typeof RequirementTypePatch>;
export interface RequirementType extends RequirementTypeInput {
  id: string;
}

/** Starter list (Ale can rename or delete them in Settings > People). ScribeAmerica's entry rules stay as they were: managers only. */
export const STARTER_REQUIREMENTS: RequirementTypeInput[] = [
  { name: "Site badge", renewalMonths: 12, remindDaysBefore: 30, requiredForStart: true, uploadRequired: false, workerMayAdd: false },
  { name: "HIPAA training", renewalMonths: 12, remindDaysBefore: 30, requiredForStart: true, uploadRequired: false, workerMayAdd: false },
  { name: "Flu shot", renewalMonths: 12, remindDaysBefore: 30, requiredForStart: false, uploadRequired: false, workerMayAdd: false },
  { name: "TB test", renewalMonths: 12, remindDaysBefore: 30, requiredForStart: true, uploadRequired: false, workerMayAdd: false },
  { name: "Background check", renewalMonths: null, remindDaysBefore: 30, requiredForStart: true, uploadRequired: false, workerMayAdd: false },
];

export const ScribeRequirementInput = z.object({
  typeId: z.string().min(1),
  completedOn: isoDate.nullable(),
  /** Left empty: completedOn plus the type's renewal months. */
  expiresOn: isoDate.nullable().optional(),
});
export type ScribeRequirementInput = z.infer<typeof ScribeRequirementInput>;

export type RequirementState = "missing" | "expired" | "expiring" | "ok";
export const REQUIREMENT_STATE_LABELS: Record<RequirementState, string> = { missing: "Missing", expired: "Expired", expiring: "Expiring soon", ok: "Up to date" };

export function requirementState(r: { completedOn: string | null; expiresOn: string | null } | null, remindDaysBefore: number, today: string): RequirementState {
  if (!r?.completedOn && !r?.expiresOn) return "missing";
  if (!r.expiresOn) return "ok";
  if (r.expiresOn < today) return "expired";
  if (daysBetween(today, r.expiresOn) <= remindDaysBefore) return "expiring";
  return "ok";
}

export function expiryFor(completedOn: string | null, renewalMonths: number | null): string | null {
  return completedOn && renewalMonths ? addMonthsIso(completedOn, renewalMonths) : null;
}

export interface ScribeRequirementView {
  typeId: string;
  name: string;
  completedOn: string | null;
  expiresOn: string | null;
  state: RequirementState;
  /** A document is on file with the approved entry (docs/adr/0058). */
  hasDocument?: boolean;
  /** The worker sent a newer entry that waits for a manager (it doesn't count yet). */
  pendingSubmissionId?: string | null;
}

export interface RequirementDueRow extends ScribeRequirementView {
  scribeId: string;
  scribeName: string;
}

// ---------------------------------------------------------------------------
// Offboarding (PEO4)

export const OFFBOARDING_ITEMS = [
  { key: "badge_return", label: "Badge returned" },
  { key: "schedule_cleared", label: "Shifts after the last day reassigned" },
  { key: "providers_told", label: "Providers told about the change" },
  { key: "exit_meeting", label: "Exit conversation held" },
  { key: "access_removed", label: "Roster access turned off" },
] as const;
export type OffboardingKey = (typeof OFFBOARDING_ITEMS)[number]["key"];

export interface OffboardingView {
  scribeId: string;
  name: string;
  lastDayAvailable: string;
  items: { key: string; label: string; doneAt: string | null; doneByName: string | null }[];
  /** Shifts still on their schedule after the last day. */
  shiftsAfterLastDay: number;
  /** Providers they worked with in the last 60 days or are scheduled with. */
  providers: { id: string; name: string; email: string | null }[];
}

export const OffboardingItemInput = z.object({ done: z.boolean() });

// ---------------------------------------------------------------------------
// Manager notes (PEO5)

export const ScribeNoteInput = z.object({ body: patientSafe(z.string().trim().min(1).max(2000)) });
export interface ScribeNoteView {
  id: string;
  body: string;
  authorName: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Probation review (PEO8)

export const ProbationInput = z.object({
  onProbation: z.boolean(),
  reason: patientSafe(z.string().trim().max(200)).nullable().optional(),
  reviewOn: isoDate.nullable().optional(),
});
export type ProbationInput = z.infer<typeof ProbationInput>;

// ---------------------------------------------------------------------------
// Scribe profile (people tab)

export const ScribePeopleInput = z.object({
  skills: SkillTags.optional(),
  employeeId: z.string().trim().max(40).nullable().optional(),
});

export interface ScribePeopleView {
  scribeId: string;
  name: string;
  employeeId: string | null;
  skills: string[];
  onboardingStage: OnboardingStage | null;
  onboardingStageAt: string | null;
  onProbation: boolean;
  probationReason: string | null;
  probationReviewOn: string | null;
  requirements: ScribeRequirementView[];
  notes: ScribeNoteView[];
  risk: RetentionRisk;
}

// ---------------------------------------------------------------------------
// Retention risk (PEO7)

export interface RetentionFacts {
  /** Worked or scheduled hours in the last 28 days. */
  recentHours: number;
  /** Hours in the 56 days before that. */
  priorHours: number;
  /** Shifts posted, time off asked for and call-outs in the last 28 days. */
  recentDrops: number;
  /** The same in the 56 days before. */
  priorDrops: number;
}

export interface RetentionRisk {
  level: "none" | "watch" | "high";
  reasons: string[];
}

/**
 * Hours dropping and drops rising often come before a resignation. A drop counts when recent
 * hours are under 70% of the prior four-week average (with at least 16 prior hours); drops
 * rise when there are 2 or more recently and more than the prior four-week average.
 */
export function retentionRisk(f: RetentionFacts): RetentionRisk {
  const reasons: string[] = [];
  const priorAvg = f.priorHours / 2;
  if (priorAvg >= 16 && f.recentHours < priorAvg * 0.7) {
    reasons.push(`Hours down ${Math.round((1 - f.recentHours / priorAvg) * 100)}% (${Math.round(f.recentHours)} h in the last 4 weeks, ${Math.round(priorAvg)} h before)`);
  }
  const priorDropAvg = f.priorDrops / 2;
  if (f.recentDrops >= 2 && f.recentDrops > priorDropAvg) {
    reasons.push(`${f.recentDrops} shifts dropped, time off or call-outs in 4 weeks (${priorDropAvg % 1 ? priorDropAvg.toFixed(1) : priorDropAvg} before)`);
  }
  return { level: reasons.length >= 2 ? "high" : reasons.length ? "watch" : "none", reasons };
}

export interface RetentionRow extends RetentionRisk {
  scribeId: string;
  name: string;
}

// ---------------------------------------------------------------------------
// Training schedule builder (PEO1)

export const TRAINING_KINDS = ["shadow", "reverse_shadow"] as const;
export type TrainingKind = (typeof TRAINING_KINDS)[number];
export const TRAINING_KIND_LABELS: Record<TrainingKind, string> = {
  shadow: "Shadow (trainee watches)",
  reverse_shadow: "Reverse shadow (trainee leads)",
};

/** Puts a trainee on some of a trainer's Shifts: each becomes a Training Shift for the trainee at the same time. */
export const TrainingPlanInput = z.object({
  traineeScribeId: z.string().min(1),
  trainerScribeId: z.string().min(1),
  trainerShiftIds: z.array(z.string().min(1)).min(1).max(40),
  kind: z.enum(TRAINING_KINDS),
});
export type TrainingPlanInput = z.infer<typeof TrainingPlanInput>;

export interface TrainingShiftView {
  shiftId: string;
  traineeScribeId: string;
  traineeName: string;
  trainerScribeId: string;
  trainerName: string;
  kind: TrainingKind;
  startsAt: string;
  endsAt: string;
  timezone: string;
  providerName: string;
  siteName: string;
}

export interface TraineeView {
  scribeId: string;
  name: string;
  soloFrom: string | null;
  done: number;
  scheduled: number;
}

// ---------------------------------------------------------------------------
// Provider tools: onboarding checklist (PRO6), satisfaction pulse (PRO4), read-only link (PRO5)

export const PROVIDER_ONBOARDING_ITEMS = [
  { key: "preferences", label: "Preferences gathered" },
  { key: "ehr_access", label: "Electronic health record (EHR) access for scribes" },
  { key: "intro_meeting", label: "Intro meeting held" },
  { key: "first_shift", label: "First scribed shift" },
] as const;
export type ProviderOnboardingKey = (typeof PROVIDER_ONBOARDING_ITEMS)[number]["key"];
/** Key to the date it was done. */
export type ProviderOnboarding = Partial<Record<ProviderOnboardingKey, string>>;
export const ProviderOnboardingInput = z.object({
  key: z.enum(PROVIDER_ONBOARDING_ITEMS.map((i) => i.key) as [ProviderOnboardingKey, ...ProviderOnboardingKey[]]),
  done: z.boolean(),
});

export const ProviderSkillsInput = z.object({ neededSkills: SkillTags });

export interface PulseView {
  id: string;
  period: string;
  rating: number | null;
  comment: string | null;
  sentAt: string | null;
  answeredAt: string | null;
}

export interface ProviderToolsView {
  providerId: string;
  name: string;
  email: string | null;
  onboarding: ProviderOnboarding;
  neededSkills: string[];
  /** A read-only link exists (only its hash is kept, so the URL is shown once when made). */
  hasShareLink: boolean;
  shareLinkCreatedAt: string | null;
  pulses: PulseView[];
}

/** What the provider's own pulse page shows (public, by token). */
export interface PublicPulse {
  providerName: string;
  orgName: string;
  period: string;
  answered: boolean;
}

export const PulseAnswerInput = z.object({
  rating: z.number().int().min(1).max(5),
  comment: patientSafe(z.string().trim().max(500)).optional(),
});

/** What a provider's read-only link shows: their upcoming Shifts and who scribes them. */
export interface PublicProviderSchedule {
  providerName: string;
  orgName: string;
  shifts: { startsAt: string; endsAt: string; timezone: string; siteName: string; scribeName: string | null }[];
}

/** The month a pulse is for, "YYYY-MM". */
export const pulsePeriod = (date: string) => date.slice(0, 7);

/**
 * PRO3: a Provider's preference document is "Updated" for a Scribe when it changed after their
 * last finished Shift with that Provider (or in the last 14 days if they never worked with them).
 */
export function preferenceUpdated(docCreatedAt: string, lastShiftEndedAt: string | null, now: number): boolean {
  const since = lastShiftEndedAt ? Date.parse(lastShiftEndedAt) : now - 14 * DAY_MS;
  return Date.parse(docCreatedAt) > since;
}
