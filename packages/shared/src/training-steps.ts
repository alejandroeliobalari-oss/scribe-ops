/**
 * Training steps (readiness WS4, docs/adr/0057). A company's onboarding is an editable, ordered list
 * of steps per path ("New scribe"), kept in versions: a draft is edited and previewed, then
 * published. Each person's progress points at the version they started on, so a published change
 * never moves anyone partway through. Pure rules and shapes shared by the API, the web app and tests.
 *
 * ScribeAmerica's path is seeded from what Roster did before: the six first-week items (same keys,
 * so earlier ticks still count), booking training shifts and the trainer sign-off.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";

// ---------------------------------------------------------------------------
// Steps

export const STEP_KINDS = ["task", "upload", "approval", "booked_shifts", "form_link", "automatic"] as const;
export type StepKind = (typeof STEP_KINDS)[number];
export const STEP_KIND_LABELS: Record<StepKind, { label: string; hint: string }> = {
  task: { label: "Task", hint: "Someone does it and ticks it." },
  upload: { label: "Upload", hint: "Done once a requirement is on file for them." },
  approval: { label: "Approval", hint: "A manager or trainer approves it, or the trainer signs off training shifts." },
  booked_shifts: { label: "Booked shifts", hint: "Done once enough training shifts are booked." },
  form_link: { label: "Form link", hint: "Opens a form on another site, then gets ticked." },
  automatic: { label: "Automatic", hint: "Roster ticks it when it can tell." },
};

export const STEP_WHO = ["worker", "manager", "trainer"] as const;
export type StepWho = (typeof STEP_WHO)[number];
/** Words for ScribeAmerica (WS6 makes them per company). */
export const STEP_WHO_LABELS: Record<StepWho, string> = { worker: "Scribe", manager: "Manager", trainer: "Trainer" };

/** What Roster can tell by itself, for automatic steps. Labels finish "Roster ticks it when …". */
export const AUTO_CHECKS = ["app_installed", "push_on", "has_phone", "intro_meeting", "signed_in", "details_confirmed"] as const;
export type AutoCheck = (typeof AUTO_CHECKS)[number];
export const AUTO_CHECK_LABELS: Record<AutoCheck, string> = {
  app_installed: "Roster is on their phone",
  push_on: "notifications are on",
  has_phone: "a phone number is on file",
  intro_meeting: "the intro meeting is booked or done",
  signed_in: "they signed in to the portal",
  details_confirmed: "they confirmed their details",
};

const label = (max: number) => patientSafe(z.string().trim().min(1).max(max));
const optionalLabel = (max: number) =>
  patientSafe(z.string().trim().max(max))
    .nullable()
    .optional()
    .transform((v) => v || null);

/** A link inside Roster ("/library") or a form on another site (https only). */
const LINK = /^(\/[^\s]*|https:\/\/[^\s]+)$/;

export const TrainingStepInput = z
  .object({
    /** Stable within a path across versions; progress ticks are keyed by it. */
    id: z
      .string()
      .trim()
      .regex(/^[a-z0-9_-]{1,40}$/i, "Letters, numbers, - and _ only"),
    title: label(80),
    hint: optionalLabel(200),
    kind: z.enum(STEP_KINDS),
    who: z.enum(STEP_WHO),
    /** Due this many days after they start; null = no due day. */
    dueDay: z.number().int().min(0).max(365).nullable().default(null),
    /** The person doing it may tick it themselves (only scribes tick in the portal). */
    selfTick: z.boolean().default(true),
    link: z.string().trim().max(500).regex(LINK, "Start with / for a Roster page, or https://").nullable().optional().transform((v) => v || null),
    check: z.enum(AUTO_CHECKS).nullable().optional().transform((v) => v ?? null),
    requirementTypeId: z.string().min(1).nullable().optional().transform((v) => v ?? null),
    shiftsNeeded: z.number().int().min(1).max(40).nullable().optional().transform((v) => v ?? null),
    /** Trainer sign-off on training shifts: the checklist and how many full sign-offs finish the step. */
    signoff: z
      .object({ items: z.array(label(80)).min(1).max(12), needed: z.number().int().min(1).max(20) })
      .nullable()
      .optional()
      .transform((v) => v ?? null),
  })
  .superRefine((s, ctx) => {
    const need = (ok: boolean, path: string, message: string) => ok || ctx.addIssue({ code: "custom", path: [path], message });
    if (s.kind === "automatic") need(!!s.check, "check", "Pick what Roster checks.");
    if (s.kind === "upload") need(!!s.requirementTypeId, "requirementTypeId", "Pick the requirement they upload.");
    if (s.kind === "booked_shifts") need(!!s.shiftsNeeded, "shiftsNeeded", "Say how many training shifts.");
    if (s.kind === "form_link") need(!!s.link?.startsWith("https://"), "link", "Add the form's https:// link.");
    if (s.signoff) need(s.kind === "approval" && s.who === "trainer", "signoff", "Sign-offs belong on a trainer approval step.");
  });
export type TrainingStepInput = z.input<typeof TrainingStepInput>;
export type TrainingStep = z.output<typeof TrainingStepInput>;

export const TrainingStepsInput = z
  .array(TrainingStepInput)
  .min(1, "Add at least one step.")
  .max(40)
  .superRefine((steps, ctx) => {
    const seen = new Set<string>();
    steps.forEach((s, i) => {
      if (seen.has(s.id)) ctx.addIssue({ code: "custom", path: [i, "id"], message: "Two steps have the same id." });
      seen.add(s.id);
    });
    if (steps.filter((s) => s.signoff).length > 1) ctx.addIssue({ code: "custom", path: [], message: "Only one step can hold the trainer sign-off." });
  });

export const TrainingPathInput = z.object({ name: label(60) });
export const SaveDraftInput = z.object({ steps: TrainingStepsInput });
export const StartPathInput = z.object({ pathId: z.string().min(1).optional() });

/** A new step id from its title, unique among the others. */
export function stepIdFor(title: string, taken: Iterable<string>): string {
  const have = new Set(taken);
  // Words joined by "_", without a trailing-underscore regex (slow on long runs of "_").
  const base =
    (title.toLowerCase().match(/[a-z0-9]+/g) ?? [])
      .join("_")
      .slice(0, 32)
      .split("_")
      .filter(Boolean)
      .join("_") || "step";
  let id = base;
  for (let n = 2; have.has(id); n++) id = `${base}_${n}`;
  return id;
}

// ---------------------------------------------------------------------------
// ScribeAmerica's steps, exactly as Roster ran them before (first-week checklist, ONB4; training
// shifts, ONB3; trainer sign-off, PEO5).

export const STARTER_SIGNOFF_ITEMS_FALLBACK = ["Charting", "Provider workflow", "EHR navigation", "Patient privacy"];

export function defaultScribeSteps(signoff: { items: string[]; needed: number }): TrainingStep[] {
  const s = (x: Omit<TrainingStepInput, "dueDay" | "selfTick"> & Partial<Pick<TrainingStepInput, "dueDay" | "selfTick">>) => TrainingStepInput.parse(x);
  return [
    s({ id: "install", title: "Put Roster on your phone", hint: "Add it to your home screen so it opens like an app.", kind: "automatic", who: "worker", check: "app_installed", link: "/install" }),
    s({ id: "push", title: "Turn on notifications", hint: "Hear about schedule changes and answers from your chief.", kind: "automatic", who: "worker", check: "push_on" }),
    s({ id: "phone", title: "Add your phone number", hint: "So your chief can reach you on shift days.", kind: "automatic", who: "worker", check: "has_phone", link: "/me" }),
    s({ id: "handbook", title: "Read the handbook", hint: "In your documents under Me.", kind: "task", who: "worker", link: "/library" }),
    s({ id: "training", title: "See your training shifts", hint: "They're on your schedule, marked Training.", kind: "task", who: "worker", link: "/" }),
    s({ id: "meet_chief", title: "Meet your chief", hint: "Book the intro meeting from the link in your email.", kind: "automatic", who: "worker", check: "intro_meeting" }),
    s({ id: "book_training", title: "Book training shifts", hint: "With a trainer, on the Training page.", kind: "booked_shifts", who: "manager", shiftsNeeded: 1, selfTick: false, link: "/training" }),
    s({ id: "trainer_signoff", title: "Trainer sign-off", hint: "The trainer signs off each training shift.", kind: "approval", who: "trainer", selfTick: false, signoff: { items: signoff.items.length ? signoff.items : STARTER_SIGNOFF_ITEMS_FALLBACK, needed: signoff.needed } }),
  ];
}
export const DEFAULT_PATH_NAME = "New scribe";

// ---------------------------------------------------------------------------
// Progress: which steps are done for one person.

export interface StepFacts {
  installed: boolean;
  pushOn: boolean;
  hasPhone: boolean;
  introMeeting: boolean;
  signedIn: boolean;
  detailsConfirmed: boolean;
  /** Requirement types on file for them. */
  requirementTypeIds: Set<string>;
  /** Training shifts booked for them. */
  trainingShifts: number;
  /** Training shifts the trainer signed off with every item checked. */
  fullSignoffs: number;
}

export const NO_FACTS: StepFacts = { installed: false, pushOn: false, hasPhone: false, introMeeting: false, signedIn: false, detailsConfirmed: false, requirementTypeIds: new Set(), trainingShifts: 0, fullSignoffs: 0 };

const AUTO: Record<AutoCheck, (f: StepFacts) => boolean> = {
  app_installed: (f) => f.installed,
  push_on: (f) => f.pushOn,
  has_phone: (f) => f.hasPhone,
  intro_meeting: (f) => f.introMeeting,
  signed_in: (f) => f.signedIn,
  details_confirmed: (f) => f.detailsConfirmed,
};

/** Whether Roster can tell the step is done, without anyone ticking it. */
export function doneByRoster(step: TrainingStep, f: StepFacts): boolean {
  switch (step.kind) {
    case "automatic":
      return !!step.check && AUTO[step.check](f);
    case "upload":
      return !!step.requirementTypeId && f.requirementTypeIds.has(step.requirementTypeId);
    case "booked_shifts":
      return f.trainingShifts >= (step.shiftsNeeded ?? 1);
    case "approval":
      return !!step.signoff && f.fullSignoffs >= step.signoff.needed;
    default:
      return false;
  }
}

export interface StepProgress {
  key: string;
  label: string;
  hint: string | null;
  link: string | null;
  kind: StepKind;
  who: StepWho;
  done: boolean;
  /** Ticked by Roster rather than a person. */
  auto: boolean;
  doneAt: string | null;
  /** The scribe may tick it in the portal. */
  workerCanTick: boolean;
  dueOn: string | null;
  overdue: boolean;
  /** Sign-off steps: full sign-offs so far and needed. */
  signoffs: { done: number; needed: number } | null;
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function stepProgress(steps: TrainingStep[], ticks: Record<string, string>, facts: StepFacts, startOn: string, today: string): StepProgress[] {
  return steps.map((s) => {
    const ticked = ticks[s.id] ?? null;
    const byRoster = doneByRoster(s, facts);
    const done = byRoster || !!ticked;
    const dueOn = s.dueDay == null ? null : addDays(startOn, s.dueDay);
    return {
      key: s.id,
      label: s.title,
      hint: s.hint,
      link: s.link,
      kind: s.kind,
      who: s.who,
      done,
      auto: byRoster && !ticked,
      doneAt: ticked,
      workerCanTick: s.who === "worker" && s.selfTick && !byRoster,
      dueOn,
      overdue: !done && !!dueOn && dueOn < today,
      signoffs: s.signoff ? { done: Math.min(facts.fullSignoffs, s.signoff.needed), needed: s.signoff.needed } : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Versions and the preview before publishing.

export type VersionStatus = "draft" | "published" | "retired";

export interface TrainingVersionView {
  id: string;
  number: number;
  status: VersionStatus;
  steps: TrainingStep[];
  publishedAt: string | null;
  publishedByName: string | null;
  updatedAt: string | null;
}

export interface TrainingPathView {
  id: string;
  name: string;
  isDefault: boolean;
  published: TrainingVersionView | null;
  draft: TrainingVersionView | null;
  /** Earlier published versions, newest first. */
  history: Pick<TrainingVersionView, "id" | "number" | "publishedAt" | "publishedByName">[];
  /** People partway through, per version number. */
  running: { versionNumber: number; count: number }[];
}

export interface StepChange {
  id: string;
  title: string;
  change: "added" | "removed" | "changed" | "moved";
  /** For "changed": which fields, in words. */
  fields: string[];
}

const FIELD_WORDS: [keyof TrainingStep, string][] = [
  ["title", "name"],
  ["hint", "hint"],
  ["kind", "kind"],
  ["who", "who does it"],
  ["dueDay", "due day"],
  ["selfTick", "who can tick it"],
  ["link", "link"],
  ["check", "what Roster checks"],
  ["requirementTypeId", "requirement"],
  ["shiftsNeeded", "shifts needed"],
  ["signoff", "sign-off"],
];

/** What a draft changes compared with the published version, in the draft's order. */
export function diffSteps(before: TrainingStep[], after: TrainingStep[]): StepChange[] {
  const old = new Map(before.map((s, i) => [s.id, { s, i }]));
  const kept = after.filter((s) => old.has(s.id)).map((s) => s.id);
  const oldOrder = before.filter((s) => after.some((a) => a.id === s.id)).map((s) => s.id);
  const out: StepChange[] = [];
  for (const s of after) {
    const o = old.get(s.id);
    if (!o) {
      out.push({ id: s.id, title: s.title, change: "added", fields: [] });
      continue;
    }
    const fields = FIELD_WORDS.filter(([k]) => JSON.stringify(o.s[k] ?? null) !== JSON.stringify(s[k] ?? null)).map(([, w]) => w);
    if (fields.length) out.push({ id: s.id, title: s.title, change: "changed", fields });
    else if (kept.indexOf(s.id) !== oldOrder.indexOf(s.id)) out.push({ id: s.id, title: s.title, change: "moved", fields: [] });
  }
  for (const s of before) if (!after.some((a) => a.id === s.id)) out.push({ id: s.id, title: s.title, change: "removed", fields: [] });
  return out;
}

export interface PublishPreview {
  changes: StepChange[];
  /** People partway through earlier versions: they keep theirs. */
  keepTheirs: { versionNumber: number; names: string[]; count: number }[];
  /** The version number new starts get once this is published. */
  nextNumber: number;
}

// ---------------------------------------------------------------------------
// A person's progress on a path (replaces the fixed first-week view).

export interface PathProgressView {
  scribeId: string;
  pathId: string;
  pathName: string;
  versionNumber: number;
  /** The path's current published version; higher than versionNumber when they're on an older one. */
  latestNumber: number;
  startedAt: string;
  /** When every scribe step was done (the portal card closes then). */
  completedAt: string | null;
  done: number;
  total: number;
  /** Scribe steps only, as the portal shows them. */
  worker: { done: number; total: number };
  items: StepProgress[];
}
