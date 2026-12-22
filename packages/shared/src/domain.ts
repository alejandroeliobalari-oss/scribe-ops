/**
 * Domain vocabulary. Names follow GLOSSARY.md at the repo root:
 * use these terms in code and UI, and avoid the synonyms the glossary lists.
 */
import { patientSafe } from "./patient-info";
import { z } from "zod";
import { isTimeZone } from "./time-zone";
import { Permission } from "./access";

/**
 * Who a user is in Roster. Scribes only use the scribe portal (docs/adr/0009); the three
 * manager roles use the admin app, with what they may do and see set in access.ts (docs/adr/0011).
 * A Client login (docs/adr/0036) is a read-only person at a Client (e.g. a practice manager at
 * University of Miami) who sees only metrics for their own Client, in the client portal.
 * A Provider login (docs/adr/0051) is a Provider or someone on their clinic team who sees only the
 * Providers they are linked to, in the provider portal at /provider.
 */
export const ROLES = ["account_manager", "senior_chief", "chief_scribe", "scribe", "client", "provider"] as const;
export const Role = z.enum(ROLES);
export type Role = z.infer<typeof Role>;

export const SHIFT_STATUSES = ["assigned", "open", "cancelled"] as const;
export const ShiftStatus = z.enum(SHIFT_STATUSES);
export type ShiftStatus = z.infer<typeof ShiftStatus>;

/** How an Open Shift gets filled. `request` is the default. */
export const FILL_MODES = ["request", "first_claim"] as const;
export const FillMode = z.enum(FILL_MODES);
export type FillMode = z.infer<typeof FillMode>;

export const REQUEST_STATUSES = ["pending", "approved", "denied", "withdrawn"] as const;
export const RequestStatus = z.enum(REQUEST_STATUSES);
export type RequestStatus = z.infer<typeof RequestStatus>;

/** Kinds of automated work, counted by the metrics dashboard as hours saved. */
export const AUTOMATION_KINDS = [
  "provider_notice",
  "shift_reminder",
  "announcement",
  "booking_invite",
  "lda_request",
  "suggestion_approved",
  "task_from_email",
  "task_from_whatsapp",
  "pickup_email",
  "provider_preview",
  "task_auto_closed",
  "rule_fired",
] as const;
export const AutomationKind = z.enum(AUTOMATION_KINDS);
export type AutomationKind = z.infer<typeof AutomationKind>;

/** Weekday numbers: 0 = Sunday ... 6 = Saturday. */
export const Weekday = z.number().int().min(0).max(6);

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const hhmm = z.string().regex(/^\d{2}:\d{2}$/, "HH:MM");
const isoDateTime = z.string().datetime({ offset: true });

export const SiteInput = z.object({
  name: z.string().min(1),
  address: z.string().optional(),
  /** IANA zone; left out, a new Site takes the company's zone (docs/adr/0068). */
  timezone: z.string().refine(isTimeZone, "Pick a time zone from the list.").optional(),
  /** Site info for Scribes (POR9). Never patient information. */
  entrance: z.string().trim().max(300).nullable().optional(),
  parking: z.string().trim().max(300).nullable().optional(),
  /** Badge notes (SCR4): where to get or show a badge. */
  badge: z.string().trim().max(300).nullable().optional(),
  clinicContact: z.string().trim().max(200).nullable().optional(),
  ehr: z.string().trim().max(60).nullable().optional(),
});
export const Site = SiteInput.extend({ id, orgId: id, timezone: z.string() });
export type Site = z.infer<typeof Site>;

export const ProviderInput = z.object({
  name: z.string().min(1),
  email: z.string().email().optional(),
  /** The provider's team (office manager, MAs): they get a copy of every provider email. */
  teamEmails: z.array(z.string().trim().email()).max(10).optional(),
  phone: z.string().optional(),
  specialty: z.string().optional(),
  siteIds: z.array(id).default([]),
  /** The Division whose Chief Scribes run this Provider's Shifts; null = senior roles only (docs/adr/0011). */
  divisionId: id.nullable().optional(),
  /** Language the Scribe should speak, e.g. "Spanish". Limits portal pickups (docs/adr/0014). */
  language: z.string().trim().max(40).nullable().optional(),
  /** Scribe gender the Provider prefers. Limits portal pickups (docs/adr/0014). */
  genderPreference: z.enum(["female", "male"]).nullable().optional(),
});
export const Provider = ProviderInput.extend({ id, orgId: id });
export type Provider = z.infer<typeof Provider>;

export const ScribeInput = z.object({
  name: z.string().min(1),
  /** Their work Google account; used only for sign-in. */
  workEmail: z.string().email(),
  /** Where emails, reminders and booking links actually go. */
  personalEmail: z.string().email().optional(),
  phone: z.string().optional(),
  startDate: isoDate.optional(),
  /** Last Day Available (LDA): last day before the scribe leaves. */
  lastDayAvailable: isoDate.nullable().optional(),
  active: z.boolean().default(true),
  /** First solo day; before it the Scribe is In Training and can't pick up shifts. Null = not in training. */
  soloFrom: isoDate.nullable().optional(),
  /** On Probation: can't pick up shifts. */
  onProbation: z.boolean().default(false),
  /** Languages spoken besides English, e.g. ["Spanish"]; matched to Provider language needs. */
  languages: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  /** Only to match a Provider's gender preference; null = not on file. */
  gender: z.enum(["female", "male"]).nullable().optional(),
  /** Divisions (docs/adr/0023): whose Chief Scribes manage this Scribe. Empty = senior roles only. Only senior roles set them. */
  divisionIds: z.array(z.string().min(1)).max(20).optional(),
});
export const Scribe = ScribeInput.extend({ id, orgId: id, userId: id.nullable(), ldaConfirmedAt: isoDateTime.nullable() });
export type Scribe = z.infer<typeof Scribe>;

export const SiteTraining = z.object({ scribeId: id, siteId: id, trainedOn: isoDate.optional() });
export type SiteTraining = z.infer<typeof SiteTraining>;

/**
 * How a Weekly Pattern repeats:
 * - "weekly": every `everyWeeks` weeks (1 = every week, 2 = every other week), counted from the week of validFrom.
 * - "monthly": on the chosen weekdays in the chosen weeks of each month (`monthWeeks`: 1-5, or -1 for the last).
 */
export const PatternRepeat = z.enum(["weekly", "monthly"]);
export type PatternRepeat = z.infer<typeof PatternRepeat>;
/** Week of the month: 1st..5th, or -1 for the last. */
export const MonthWeek = z.union([z.literal(-1), z.number().int().min(1).max(5)]);

export const WeeklyPatternInput = z.object({
  providerId: id,
  siteId: id,
  weekdays: z.array(Weekday).min(1),
  /** Omitted: "weekly". Not defaulted here, so a partial edit never resets it. */
  repeat: PatternRepeat.optional(),
  /** Weekly only. Omitted: 1 (every week). */
  everyWeeks: z.number().int().min(1).max(4).optional(),
  /** Monthly only. Omitted: []. */
  monthWeeks: z.array(MonthWeek).optional(),
  startTime: hhmm,
  endTime: hhmm,
  /** The regular Scribe; null generates Open Shifts. */
  scribeId: id.nullable(),
  validFrom: isoDate,
  validUntil: isoDate.nullable(),
  /** Virtual (remote) Shifts (SCH6, docs/adr/0025). Omitted: false. */
  remote: z.boolean().optional(),
});
export const WeeklyPattern = WeeklyPatternInput.extend({ id, orgId: id });
export type WeeklyPattern = z.infer<typeof WeeklyPattern>;

/** Shift Incentive: extra pay in cents (up to $10,000). */
export const IncentiveCents = z.number().int().min(1).max(1_000_000);
export const IncentiveNote = patientSafe(z.string().trim().max(120));

/** "$50" or "$12.50". */
export function formatIncentive(cents: number): string {
  return `$${cents % 100 === 0 ? (cents / 100).toLocaleString("en-US") : (cents / 100).toFixed(2)}`;
}

/** "+$50 bonus (per hour)". */
export function describeIncentive(s: { incentiveCents: number | null; incentiveNote?: string | null }): string | null {
  if (!s.incentiveCents) return null;
  return `+${formatIncentive(s.incentiveCents)} bonus${s.incentiveNote ? ` (${s.incentiveNote})` : ""}`;
}

export const ShiftInput = z.object({
  providerId: id,
  siteId: id,
  scribeId: id.nullable(),
  startsAt: isoDateTime,
  endsAt: isoDateTime,
  fillMode: FillMode.default("request"),
  notes: patientSafe(z.string()).nullable().optional(),
  incentiveCents: IncentiveCents.nullable().optional(),
  incentiveNote: IncentiveNote.nullable().optional(),
  precharted: z.boolean().optional(),
  /** Virtual (remote) Shift (SCH6, docs/adr/0025). */
  remote: z.boolean().optional(),
  /** Overrides of the Provider's language and gender preference (information only, docs/adr/0012). */
  language: z.string().trim().max(40).nullable().optional(),
  genderPreference: z.enum(["female", "male"]).nullable().optional(),
});
export const Shift = ShiftInput.extend({
  id,
  orgId: id,
  status: ShiftStatus,
  patternId: id.nullable(),
  /** True when an Admin edited a generated Shift; the generator must not overwrite it. */
  isException: z.boolean(),
  openedAt: isoDateTime.nullable(),
  filledAt: isoDateTime.nullable(),
});
export type Shift = z.infer<typeof Shift>;

export const ShiftRequest = z.object({
  id,
  shiftId: id,
  scribeId: id,
  status: RequestStatus,
  createdAt: isoDateTime,
});
export type ShiftRequest = z.infer<typeof ShiftRequest>;

export const DropRequest = z.object({
  id,
  shiftId: id,
  scribeId: id,
  reason: z.string().optional(),
  /** Same-day call-out rather than a planned drop. */
  isCallOut: z.boolean(),
  status: RequestStatus,
  createdAt: isoDateTime,
});
export type DropRequest = z.infer<typeof DropRequest>;

const WordShape = z.object({ one: z.string(), many: z.string() });

export const Me = z.object({
  userId: id,
  orgId: id,
  email: z.string().email(),
  name: z.string(),
  role: Role,
  scribeId: id.nullable(),
  /** What this user may do in the admin app (access.ts). Empty for Scribes. */
  permissions: z.array(Permission),
  /** Their role's name (custom roles, docs/adr/0065); absent for Scribes and outside logins. */
  roleName: z.string().optional(),
  /** Their role's id: a built-in kind or rol_...; absent for Scribes and outside logins. */
  roleId: z.string().optional(),
  /** Divisions a Chief Scribe manages; null = every Division (senior roles). */
  divisionIds: z.array(id).nullable(),
  /** The company's time zone (orgs.timezone, docs/adr/0068): "today", hours and times follow it. */
  orgTimezone: z.string(),
  /** Feature flags resolved for this user (flags.ts). */
  flags: z.record(z.string(), z.boolean()),
  /** Minutes of inactivity before sign-out, or null when Idle sign-out is off (docs/adr/0016). */
  idleTimeoutMinutes: z.number().nullable(),
  /** View as (ADM5): the senior manager acting as this user in Roster. Absent normally. */
  viewAsBy: z.object({ userId: id, name: z.string() }).optional(),
  /** Set while Roster support is looking at this company, read only (docs/adr/0071). */
  support: z.object({ staffName: z.string(), endsAt: z.string() }).optional(),
  /** User type switcher (docs/adr/0021): true where it exists (local and staging) and this person may use it. */
  userSwitcher: z.boolean().optional(),
  /** Cover when away (ADM6): managers this user is covering for today. */
  coveringFor: z.array(z.object({ userId: id, name: z.string() })).optional(),
  /** Managers: the page Roster opens on, a nav item id (MET1, docs/adr/0031; any page since docs/adr/0043). */
  startPage: z.string().optional(),
  /** Client logins (docs/adr/0036): the Client whose metrics they see. */
  client: z.object({ id, name: z.string() }).optional(),
  /** Provider logins (docs/adr/0051): the Providers they are linked to. */
  providers: z.array(z.object({ id, name: z.string() })).optional(),
  /**
   * The company's words (docs/adr/0066): worker, place, provider, level and built-in role names.
   * Absent when they are Roster's defaults (words.ts MEDICAL_SCRIBE_WORDS); read with resolveWords().
   */
  words: z
    .object({
      kit: z.enum(["medical_scribes", "medical_assistants"]).nullable(),
      worker: WordShape,
      place: WordShape,
      provider: WordShape,
      client: WordShape,
      division: WordShape,
      roles: z.object({ account_manager: z.string(), senior_chief: z.string(), chief_scribe: z.string() }),
    })
    .optional(),
  /**
   * True when the company has no Client level (docs/adr/0070): it staffs only its own locations,
   * so client pages, client logins and client reports are hidden. Absent for a clients company.
   */
  noClients: z.literal(true).optional(),
  /** True while the company's first-run setup is unfinished and this person can work on it (docs/adr/0072). */
  settingUp: z.literal(true).optional(),
  /** Their company (docs/adr/0067): name, address and logo, shown in the app's header. */
  company: z.object({ id, name: z.string(), slug: z.string().nullable(), logoUrl: z.string().nullable(), brandColor: z.string().nullable(), /** The first domain of its sign-in rule, for email examples. */ emailDomain: z.string().optional() }).optional(),
});
export type Me = z.infer<typeof Me>;

/**
 * Email Templates the app sends automatically. provider_notice and provider_unfilled are both
 * Provider Notices (scribe changed / shift unfilled).
 */
export const EMAIL_TEMPLATE_SYSTEM_KEYS = ["provider_notice", "provider_unfilled", "shift_reminder", "booking_invite", "lda_request", "pickup_confirmation", "posted_shift_taken", "provider_weekly_preview", "provider_coverage_found", "provider_still_open", "assigned_confirmation", "scribe_released"] as const;
export const EmailTemplateSystemKey = z.enum(EMAIL_TEMPLATE_SYSTEM_KEYS);
export type EmailTemplateSystemKey = z.infer<typeof EmailTemplateSystemKey>;

export const EmailTemplateInput = z.object({
  name: z.string().min(1),
  subject: z.string().min(1),
  /** Body with {{placeholders}} such as {{provider.name}} or {{shift.date}}. */
  body: z.string().min(1),
});
export const EmailTemplate = EmailTemplateInput.extend({
  id,
  orgId: id,
  /** Set for templates the app sends automatically; these can be edited but not deleted. */
  systemKey: EmailTemplateSystemKey.nullable(),
  updatedAt: isoDateTime,
});
export type EmailTemplate = z.infer<typeof EmailTemplate>;

export const TaskInput = z.object({
  title: patientSafe(z.string().min(1)),
  details: patientSafe(z.string()).optional(),
  dueDate: isoDate.nullable().optional(),
  /** Deadline time on dueDate, in the organization's time zone; null = end of that day. */
  dueTime: hhmm.nullable().optional(),
  /** A Chief Scribe (or Senior Chief) a senior role gave this Task to; only senior roles set it. */
  assignedTo: id.nullable().optional(),
  providerId: id.nullable().optional(),
  scribeId: id.nullable().optional(),
  shiftId: id.nullable().optional(),
});
export const Task = TaskInput.extend({
  id,
  orgId: id,
  status: z.enum(["open", "done", "dismissed"]),
  source: z.enum(["manual", "email", "whatsapp", "change_request", "feedback", "rule", "chat", "provider_portal"]),
  createdBy: id.nullable(),
  /** Who assigned it (a senior role). */
  assignedBy: id.nullable(),
  /** Why the assignee last moved the deadline, who did and when; the assigner is told. */
  deadlineReason: z.string().nullable(),
  deadlineMovedBy: id.nullable(),
  deadlineMovedAt: isoDateTime.nullable(),
  gmailMessageId: z.string().nullable(),
  /** The chat message an AI-made Task came from (docs/adr/0038). */
  chatMessageId: id.nullable().optional(),
  /** Made by AI and not yet looked at: shows the AI tag with Keep and Dismiss. */
  aiReview: z.boolean().optional(),
  completedAt: isoDateTime.nullable(),
  createdAt: isoDateTime,
});
export type Task = z.infer<typeof Task>;

/**
 * AI Suggestions: changes proposed from an email, applied only on Admin approval.
 * Each kind has its own payload shape.
 */
export const SuggestionPayload = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("lda_update"), scribeId: id, lastDayAvailable: isoDate.nullable() }),
  z.object({ kind: z.literal("create_task"), task: TaskInput }),
  z.object({ kind: z.literal("drop_request"), shiftId: id, scribeId: id, reason: z.string().optional(), isCallOut: z.boolean() }),
  z.object({ kind: z.literal("shift_request"), shiftId: id, scribeId: id }),
  z.object({
    kind: z.literal("provider_contact_update"),
    providerId: id,
    email: z.string().email().optional(),
    phone: z.string().optional(),
  }),
  z.object({ kind: z.literal("preference_note"), providerId: id, note: patientSafe(z.string().min(1)) }),
  z.object({
    kind: z.literal("new_scribe"),
    scribe: ScribeInput.pick({ name: true, workEmail: true, personalEmail: true, phone: true, startDate: true }),
  }),
  /** Command bar (AI2): give these Shifts to another Scribe, or open them (toScribeId null). Labels are for the Review Queue only. */
  z.object({
    kind: z.literal("reassign_shifts"),
    shiftIds: z.array(id).min(1).max(40),
    toScribeId: id.nullable(),
    toScribeName: z.string().nullable(),
    shiftLabels: z.array(z.string()).max(40),
  }),
  /** Clinic schedule email (AI3): a new Regular Schedule for a Provider, optionally ending one it replaces. */
  z.object({
    kind: z.literal("schedule_change"),
    providerId: id,
    siteId: id,
    weekdays: z.array(Weekday).min(1),
    startTime: hhmm,
    endTime: hhmm,
    validFrom: isoDate,
    replacesPatternId: id.nullable(),
    /** e.g. "Mon, Wed 08:00-17:00 at North Clinic from 2027-01-04" */
    label: z.string(),
  }),
]);
export type SuggestionPayload = z.infer<typeof SuggestionPayload>;
export const SUGGESTION_KINDS = SuggestionPayload.options.map((o) => o.shape.kind.value);

export const Suggestion = z.object({
  id,
  orgId: id,
  kind: z.enum(["lda_update", "create_task", "drop_request", "shift_request", "provider_contact_update", "preference_note", "new_scribe", "reassign_shifts", "schedule_change"]),
  status: z.enum(["pending", "approved", "rejected", "expired"]),
  summary: z.string(),
  rationale: z.string().nullable(),
  payload: SuggestionPayload,
  confidence: z.number().int().min(0).max(100).nullable(),
  gmailMessageId: z.string().nullable(),
  createdAt: isoDateTime,
});
export type Suggestion = z.infer<typeof Suggestion>;
