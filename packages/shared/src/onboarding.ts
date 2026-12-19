/**
 * Round-three onboarding (docs/adr/0042): New hire in one step (ONB3), the first-week checklist
 * for new Scribes (ONB4), New chief setup (ONB5), the portal invite campaign (SEC2) and
 * Confirm my details (TRU1). Pure rules and shapes, shared by the API, the web app and tests.
 */
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || undefined);

// ---------------------------------------------------------------------------
// Runs: each step of a one-step flow, shown as done or failed with a retry.

export const ONBOARDING_STEP_STATUSES = ["done", "failed", "skipped", "needs_manual"] as const;
export type OnboardingStepStatus = (typeof ONBOARDING_STEP_STATUSES)[number];

export const NEW_HIRE_STEPS = ["scribe", "divisions", "training_sites", "training_shifts", "booking_link", "invite", "checklist"] as const;
export type NewHireStep = (typeof NEW_HIRE_STEPS)[number];
export const NEW_CHIEF_STEPS = ["account", "scribe_link", "saved_views", "task_rules", "welcome"] as const;
export type NewChiefStep = (typeof NEW_CHIEF_STEPS)[number];
export type OnboardingStepKey = NewHireStep | NewChiefStep;

export const ONBOARDING_STEP_LABELS: Record<OnboardingStepKey, string> = {
  scribe: "Add the scribe",
  divisions: "Set Home Division",
  training_sites: "Set sites to train at",
  training_shifts: "Book training shifts",
  booking_link: "Send the intro meeting link",
  invite: "Send the portal invite and welcome email",
  checklist: "Start the first-week checklist",
  account: "Add the Chief Scribe sign-in",
  scribe_link: "Keep their scribe record linked",
  saved_views: "Add starter saved views",
  task_rules: "Add starter Task rules",
  welcome: "Send the welcome email",
};

export interface OnboardingStep {
  key: OnboardingStepKey;
  status: OnboardingStepStatus;
  /** One plain sentence: what happened, or why it failed. */
  detail: string | null;
  /** When an email couldn't go from Roster: a ready-to-send Gmail compose link. */
  composeUrl?: string | null;
  at: string;
}

export interface OnboardingRunView {
  id: string;
  kind: "new_hire" | "new_chief";
  subjectId: string;
  subjectName: string;
  steps: OnboardingStep[];
  createdAt: string;
}

/** Steps a manager can try again from the run's card. */
export const RETRYABLE_STEPS: OnboardingStepKey[] = ["training_shifts", "booking_link", "invite", "saved_views", "task_rules", "welcome"];
export const canRetry = (s: Pick<OnboardingStep, "key" | "status">) => (s.status === "failed" || s.status === "needs_manual") && RETRYABLE_STEPS.includes(s.key);

/** Done means nothing is left to do; needs_manual still asks the manager for one tap. */
export function runOutcome(steps: Pick<OnboardingStep, "status">[]): "done" | "attention" {
  return steps.some((s) => s.status === "failed" || s.status === "needs_manual") ? "attention" : "done";
}

// ---------------------------------------------------------------------------
// ONB3 New hire in one step.

export const NewHireInput = z.object({
  name: z.string().trim().min(1).max(120),
  workEmail: z.string().trim().toLowerCase().email(),
  personalEmail: z
    .string()
    .trim()
    .toLowerCase()
    .email()
    .optional()
    .or(z.literal("").transform(() => undefined)),
  phone: optionalText(40),
  startDate: isoDate.optional(),
  /** First solo day; until then the Scribe is In Training. */
  soloFrom: isoDate.optional(),
  /** Home Division first, then any others. */
  divisionIds: z.array(z.string().min(1)).max(20).default([]),
  /** Sites the new hire will train at. */
  trainingSiteIds: z.array(z.string().min(1)).max(20).default([]),
  /** Book Training Shifts shadowing this trainer on these of the trainer's Shifts. */
  trainerScribeId: z.string().min(1).optional(),
  trainerShiftIds: z.array(z.string().min(1)).max(40).default([]),
  sendBookingLink: z.boolean().default(true),
  sendInvite: z.boolean().default(true),
});
export type NewHireInput = z.input<typeof NewHireInput>;

// ---------------------------------------------------------------------------
// ONB5 New chief setup.

export const NewChiefInput = z.object({
  name: z.string().trim().min(1).max(120),
  /** Their manager sign-in. A Scribe's work email can't be reused, so it is a different address. */
  email: z.string().trim().toLowerCase().email(),
  divisionIds: z.array(z.string().min(1)).min(1, "Pick at least one Division.").max(20),
  /** The Scribe record of a Scribe who becomes a Chief Scribe. It stays active and linked. */
  scribeId: z.string().min(1).optional(),
  starterViews: z.boolean().default(true),
  starterRules: z.boolean().default(true),
  sendWelcome: z.boolean().default(true),
});
export type NewChiefInput = z.input<typeof NewChiefInput>;

/** Starter Task rules every new Chief Scribe gets (ids in TASK_RULE_STARTERS). */
export const CHIEF_STARTER_RULES = ["call_out", "time_off", "scribe_sick"] as const;
/** At most this many Site views, plus "Today, day view". */
export const CHIEF_STARTER_SITE_VIEWS = 4;

export function starterViews(sites: { id: string; name: string }[]): { name: string; params: string }[] {
  const views = [{ name: "Today, day view", params: "view=day" }];
  for (const s of [...sites].sort((a, b) => a.name.localeCompare(b.name)).slice(0, CHIEF_STARTER_SITE_VIEWS)) {
    views.push({ name: s.name.slice(0, 40), params: new URLSearchParams({ site: s.id, view: "week" }).toString() });
  }
  return views;
}

// ---------------------------------------------------------------------------
// ONB4 First-week checklist.

export const FIRST_WEEK_ITEMS = ["install", "push", "phone", "handbook", "training", "meet_chief"] as const;
export type FirstWeekItem = (typeof FIRST_WEEK_ITEMS)[number];

export const FIRST_WEEK_LABELS: Record<FirstWeekItem, { label: string; hint: string; link: string | null }> = {
  install: { label: "Put Roster on your phone", hint: "Add it to your home screen so it opens like an app.", link: "/install" },
  push: { label: "Turn on notifications", hint: "Hear about schedule changes and answers from your chief.", link: null },
  phone: { label: "Add your phone number", hint: "So your chief can reach you on shift days.", link: "/me" },
  handbook: { label: "Read the handbook", hint: "In your documents under Me.", link: "/library" },
  training: { label: "See your training shifts", hint: "They're on your schedule, marked Training.", link: "/" },
  meet_chief: { label: "Meet your chief", hint: "Book the intro meeting from the link in your email.", link: null },
};

/** What Roster can tell by itself; the rest the Scribe ticks. */
export interface FirstWeekFacts {
  installed: boolean;
  pushOn: boolean;
  hasPhone: boolean;
  /** The intro meeting is booked or done. */
  metChief: boolean;
}

export interface FirstWeekItemView {
  key: FirstWeekItem;
  label: string;
  hint: string;
  link: string | null;
  done: boolean;
  /** Ticked by Roster rather than the Scribe. */
  auto: boolean;
  doneAt: string | null;
}

export interface FirstWeekView {
  scribeId: string;
  startedAt: string;
  completedAt: string | null;
  done: number;
  total: number;
  items: FirstWeekItemView[];
}

export function firstWeekItems(ticks: Record<string, string>, facts: FirstWeekFacts): FirstWeekItemView[] {
  const auto: Partial<Record<FirstWeekItem, boolean>> = { install: facts.installed, push: facts.pushOn, phone: facts.hasPhone, meet_chief: facts.metChief };
  return FIRST_WEEK_ITEMS.map((key) => {
    const ticked = ticks[key] ?? null;
    const byRoster = !!auto[key];
    return { key, ...FIRST_WEEK_LABELS[key], done: byRoster || !!ticked, auto: byRoster && !ticked, doneAt: ticked };
  });
}

export const FirstWeekTickInput = z.object({ item: z.enum(FIRST_WEEK_ITEMS), done: z.boolean().default(true) });

// ---------------------------------------------------------------------------
// SEC2 Portal invite campaign.

export interface InviteStatusRow {
  scribeId: string;
  name: string;
  workEmail: string;
  divisionNames: string[];
  invitedAt: string | null;
  inviteCount: number;
  signedIn: boolean;
  installed: boolean;
  pushOn: boolean;
}

export const INVITE_STAGES = ["not_invited", "invited", "signed_in", "installed", "push_on"] as const;
export type InviteStage = (typeof INVITE_STAGES)[number];
export const INVITE_STAGE_LABELS: Record<InviteStage, string> = {
  not_invited: "Not invited",
  invited: "Invited",
  signed_in: "Signed in",
  installed: "On their phone",
  push_on: "Notifications on",
};
/** The furthest step a Scribe has reached; a later step implies the earlier ones. */
export function inviteStage(r: Pick<InviteStatusRow, "invitedAt" | "signedIn" | "installed" | "pushOn">): InviteStage {
  if (r.pushOn) return "push_on";
  if (r.installed) return "installed";
  if (r.signedIn) return "signed_in";
  return r.invitedAt ? "invited" : "not_invited";
}

export const InviteSendInput = z.object({
  /** Send to these Scribes. */
  scribeIds: z.array(z.string().min(1)).max(500).optional(),
  /** Or everyone (in this Division) who hasn't signed in yet. */
  divisionId: z.string().min(1).optional(),
  /** With divisionId or no ids: only Scribes never invited (first campaign) instead of everyone not signed in (resend). */
  onlyNotInvited: z.boolean().default(false),
});
export type InviteSendInput = z.input<typeof InviteSendInput>;

export interface InviteSendResult {
  sent: number;
  /** Gmail isn't connected or a send failed: open these yourself. */
  manual: { scribeId: string; name: string; composeUrl: string }[];
  failed: number;
}

/** Sends happen in batches this size so a campaign stays within the Worker's limits. */
export const INVITE_BATCH = 40;

export function portalInviteEmail(s: { name: string; workEmail: string }, appUrl: string, opts: { welcome?: boolean; chiefName?: string } = {}) {
  const first = s.name.trim().split(/\s+/)[0] || s.name;
  const lines = [
    `Hi ${first},`,
    "",
    opts.welcome ? "Welcome to the team! You're set up in Roster, where you'll see your schedule and training shifts, pick up open shifts and ask for time off." : "You're set up in Roster, where you'll see your schedule, pick up open shifts and ask for time off.",
    `Sign in at ${appUrl} with your work Google account (${s.workEmail}).`,
    "",
    "On your phone, open that link and choose Add to Home screen to keep it one tap away.",
  ];
  if (opts.welcome) {
    lines.push("", "Your first week, Roster shows a short checklist: put Roster on your phone, turn on notifications, add your phone number, read the handbook, see your training shifts and meet your chief.");
    if (opts.chiefName) lines.push("", `See you soon,`, opts.chiefName);
  }
  return { subject: opts.welcome ? "Welcome! Your Roster sign-in" : "Your Roster sign-in", body: lines.join("\n") };
}

export function chiefWelcomeEmail(c: { name: string; email: string }, appUrl: string, divisionNames: string[], fromName: string) {
  const first = c.name.trim().split(/\s+/)[0] || c.name;
  const divs = divisionNames.length ? divisionNames.join(", ") : "your Divisions";
  const body = [
    `Hi ${first},`,
    "",
    `You're now a Chief Scribe in Roster for ${divs}.`,
    `Sign in at ${appUrl} with ${c.email}.`,
    "",
    "Your first steps:",
    "1. Open Today to see your Divisions' shifts, gaps and requests.",
    "2. Connect your Gmail when Roster asks, so your Task rules can read new mail.",
    "3. Check Tasks > Task rules: you already have rules for call-outs, time off requests and scribes out sick.",
    "4. Your saved views are on the Calendar, one per Site.",
    "5. Turn on notifications on your phone from the bell.",
    "",
    fromName,
  ].join("\n");
  return { subject: "Welcome to Roster as a Chief Scribe", body };
}

// ---------------------------------------------------------------------------
// TRU1 Confirm my details.

/** Scribes confirm their details every 6 months. */
export const DETAILS_CONFIRM_DAYS = 182;

export function detailsDue(confirmedAt: string | null, now: Date): boolean {
  if (!confirmedAt) return true;
  return now.getTime() - Date.parse(confirmedAt) >= DETAILS_CONFIRM_DAYS * 86_400_000;
}

export function detailsDueOn(confirmedAt: string | null): string | null {
  if (!confirmedAt) return null;
  return new Date(Date.parse(confirmedAt) + DETAILS_CONFIRM_DAYS * 86_400_000).toISOString().slice(0, 10);
}

export interface MyDetails {
  phone: string | null;
  personalEmail: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  confirmedAt: string | null;
  due: boolean;
}

export const ConfirmDetailsInput = z.object({
  phone: z.string().trim().max(40).nullable().optional(),
  personalEmail: z.string().trim().toLowerCase().email().max(200).nullable().optional().or(z.literal("").transform(() => null)),
  emergencyContactName: z.string().trim().max(120).nullable().optional(),
  emergencyContactPhone: z.string().trim().max(40).nullable().optional(),
});
export type ConfirmDetailsInput = z.input<typeof ConfirmDetailsInput>;

export interface DetailsStatusRow {
  scribeId: string;
  name: string;
  divisionNames: string[];
  confirmedAt: string | null;
  /** When the next confirmation is due; null = never confirmed. */
  dueOn: string | null;
  overdue: boolean;
  hasEmergencyContact: boolean;
}

/** What a manager sees on a Scribe's profile: first week, invite and details. */
export interface ScribeOnboardingView {
  firstWeek: FirstWeekView | null;
  invite: InviteStatusRow | null;
  details: { confirmedAt: string | null; dueOn: string | null; overdue: boolean; emergencyContactName: string | null; emergencyContactPhone: string | null };
  /** The manager account of a Scribe who became a Chief Scribe (ONB5). */
  managerAccount: { userId: string; name: string; role: string } | null;
}
