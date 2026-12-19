/**
 * Chief daily operations (round-three ideas WS6, docs/adr/0047): the on-call chief rota (CHF1),
 * chief backups on days off (SEN5), the tomorrow risk check (CHF2), the call-out call list (CHF3)
 * and shift confirmations (SEC3). Pure rules and API shapes; the API computes, the web app shows.
 */
import { z } from "zod";
import { addDays, weekdayOf, zonedParts } from "./schedule";
import { ORG_TIMEZONE } from "./org-today";
import { patientSafe } from "./patient-info";

const id = z.string().min(1);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

// ---------------------------------------------------------------------------
// Settings (Settings > Filling shifts, "Chief daily operations" card)

export const ChiefOpsSettings = z.object({
  /** Office hours in the organization's time zone. Outside them, urgent notices go to the on-call chief first. */
  officeStart: hhmm,
  officeEnd: hhmm,
  /** Weekdays with office hours, 0 = Sunday. Other days are on-call all day. */
  officeDays: z.array(z.number().int().min(0).max(6)).max(7),
  /** Minutes the on-call chief has to answer a call-out before the Division's own chiefs are alerted too. */
  onCallFirstMinutes: z.number().int().min(5).max(240),
  /** Tomorrow risk check (CHF2): sent to each chief at this local hour. */
  riskCheckOn: z.boolean(),
  riskCheckHour: z.number().int().min(6).max(22),
  /** A Scribe with fewer finished shifts than this counts as new. */
  newScribeShifts: z.number().int().min(1).max(50),
  /** Shift confirmations (SEC3). */
  confirmationsOn: z.boolean(),
  /** Scribes are asked to confirm shifts this many days ahead. */
  confirmDaysAhead: z.number().int().min(1).max(21),
  /** Unconfirmed shifts this many days out (or fewer) show on Coverage and in the risk check. */
  unconfirmedWarnDays: z.number().int().min(1).max(14),
});
export type ChiefOpsSettings = z.infer<typeof ChiefOpsSettings>;

export const DEFAULT_CHIEF_OPS_SETTINGS: ChiefOpsSettings = {
  officeStart: "08:00",
  officeEnd: "17:00",
  officeDays: [1, 2, 3, 4, 5],
  onCallFirstMinutes: 15,
  riskCheckOn: true,
  riskCheckHour: 15,
  newScribeShifts: 5,
  confirmationsOn: true,
  confirmDaysAhead: 7,
  unconfirmedWarnDays: 2,
};

// ---------------------------------------------------------------------------
// On-call chief rota (CHF1)

/**
 * Office hours or not, at an instant, in the organization's time zone. The on-call shift that
 * covers a night belongs to the evening it starts: 2 am on Tuesday is Monday's on-call. Returns
 * null in office hours, else the rota date that covers this moment.
 */
export function onCallDateAt(now: Date, s: Pick<ChiefOpsSettings, "officeStart" | "officeEnd" | "officeDays">, timeZone = ORG_TIMEZONE): string | null {
  const { date: today, time } = zonedParts(now, timeZone);
  const officeDay = s.officeDays.includes(weekdayOf(today));
  if (officeDay && time >= s.officeStart && time < s.officeEnd) return null;
  // Before opening, the night still belongs to the previous evening's on-call.
  if (time < s.officeStart) return addDays(today, -1);
  return today;
}

/** One cell of the rota: who is on call for one Division on one date's evening (and the night after). */
export const OnCallEntry = z.object({
  id,
  date,
  divisionId: id,
  userId: id,
  name: z.string(),
  /** The chief's text number (Settings > You), for tap to text. */
  phone: z.string().nullable(),
});
export type OnCallEntry = z.infer<typeof OnCallEntry>;

export const OnCallWeek = z.object({
  weekStart: date,
  divisions: z.array(z.object({ id, name: z.string() })),
  /** People who can be put on call: managers, with the Divisions they look after (empty = all). */
  people: z.array(z.object({ userId: id, name: z.string(), divisionIds: z.array(id), senior: z.boolean() })),
  entries: z.array(OnCallEntry),
  /** Can the signed-in manager change this rota (their own Divisions; seniors all). */
  canEdit: z.boolean(),
});
export type OnCallWeek = z.infer<typeof OnCallWeek>;

/** Set one or more cells; userId null clears them. */
export const OnCallSetInput = z.object({
  dates: z.array(date).min(1).max(31),
  divisionIds: z.array(id).min(1).max(40),
  userId: id.nullable(),
});
export type OnCallSetInput = z.infer<typeof OnCallSetInput>;

/** Copy a week to the next `weeks` weeks (the "repeat" in the editor). */
export const OnCallRepeatInput = z.object({
  weekStart: date,
  weeks: z.number().int().min(1).max(12),
  /** Only these Divisions; empty = every Division the manager can edit. */
  divisionIds: z.array(id).max(40).default([]),
  /** Replace cells that are already filled in later weeks. */
  overwrite: z.boolean().default(false),
});
export type OnCallRepeatInput = z.infer<typeof OnCallRepeatInput>;

/** Who is on call right now (or tonight, in office hours), per Division the viewer sees. */
export const OnCallNow = z.object({
  /** True outside office hours: urgent notices go to the people below first. */
  offHours: z.boolean(),
  /** The rota date shown: tonight's in office hours, the current one outside. */
  date,
  rows: z.array(z.object({ divisionId: id, divisionName: z.string(), userId: id.nullable(), name: z.string().nullable(), phone: z.string().nullable() })),
});
export type OnCallNow = z.infer<typeof OnCallNow>;

/** The portal's call-out screen: the on-call chief for this Shift, when it's outside office hours. */
export const PortalOnCall = z.object({ offHours: z.boolean(), name: z.string().nullable(), phone: z.string().nullable() });
export type PortalOnCall = z.infer<typeof PortalOnCall>;

// ---------------------------------------------------------------------------
// Chief backup on days off (SEN5)

export const BackupInput = z.object({
  /** The chief who is away; defaults to the signed-in manager. Seniors may set anyone's. */
  userId: id.optional(),
  backupUserId: id.nullable(),
});
export type BackupInput = z.infer<typeof BackupInput>;

export const DayOffInput = z.object({ userId: id.optional(), dates: z.array(date).min(1).max(31), off: z.boolean() });
export type DayOffInput = z.infer<typeof DayOffInput>;

export const BackupRow = z.object({
  userId: id,
  name: z.string(),
  backupUserId: id.nullable(),
  backupName: z.string().nullable(),
  /** Upcoming days off (marked here, or approved time off on their own scribe record), next 60 days. */
  daysOff: z.array(z.object({ date, source: z.enum(["marked", "time_off"]) })),
  /** Off today, so their backup is covering now. */
  offToday: z.boolean(),
});
export type BackupRow = z.infer<typeof BackupRow>;

// ---------------------------------------------------------------------------
// Tomorrow risk check (CHF2)

export const RISK_KINDS = ["open", "unconfirmed", "new_scribe", "first_day", "training", "overtime"] as const;
export type RiskKind = (typeof RISK_KINDS)[number];

export const RISK_LABEL: Record<RiskKind, string> = {
  open: "Still open",
  unconfirmed: "Not confirmed",
  new_scribe: "New scribe",
  first_day: "Provider's first day",
  training: "Training shift",
  overtime: "Overtime",
};

/** What the risk rules need to know about one Shift. */
export interface RiskFacts {
  status: "assigned" | "open" | "cancelled";
  hasScribe: boolean;
  /** Finished shifts the Scribe has worked; null = no Scribe. */
  scribeShiftCount: number | null;
  /** Earlier (not cancelled) Shifts this Provider has had. */
  providerPriorShifts: number;
  isTraining: boolean;
  /** Scheduled hours in the Shift's Sunday-to-Saturday week, this one included. */
  weekHours: number;
  weeklyLimit: number;
  /** Null when confirmations are off or the Shift has nobody to confirm it. */
  confirmed: boolean | null;
}

export function shiftRisks(f: RiskFacts, s: Pick<ChiefOpsSettings, "newScribeShifts">): RiskKind[] {
  if (f.status === "cancelled") return [];
  const out: RiskKind[] = [];
  if (f.status === "open" || !f.hasScribe) out.push("open");
  if (f.hasScribe && f.confirmed === false) out.push("unconfirmed");
  if (f.hasScribe && f.scribeShiftCount !== null && f.scribeShiftCount < s.newScribeShifts) out.push("new_scribe");
  if (f.providerPriorShifts === 0) out.push("first_day");
  if (f.isTraining) out.push("training");
  if (f.hasScribe && f.weeklyLimit > 0 && f.weekHours > f.weeklyLimit) out.push("overtime");
  return out;
}

export const RiskShift = z.object({
  id,
  startsAt: z.string(),
  endsAt: z.string(),
  timezone: z.string(),
  providerName: z.string(),
  siteName: z.string(),
  divisionId: id.nullable(),
  scribeId: id.nullable(),
  scribeName: z.string().nullable(),
  scribePhone: z.string().nullable(),
  risks: z.array(z.enum(RISK_KINDS)),
});
export type RiskShift = z.infer<typeof RiskShift>;

export const TomorrowRisks = z.object({
  date,
  /** Every Shift that day, risky first. */
  shifts: z.array(RiskShift),
  counts: z.record(z.enum(RISK_KINDS), z.number()),
});
export type TomorrowRisks = z.infer<typeof TomorrowRisks>;

export function countRisks(shifts: Pick<RiskShift, "risks">[]): Record<RiskKind, number> {
  const out = Object.fromEntries(RISK_KINDS.map((k) => [k, 0])) as Record<RiskKind, number>;
  for (const s of shifts) for (const r of s.risks) out[r] += 1;
  return out;
}

/** "2 still open, 1 not confirmed, 1 new scribe": the notification body. Empty when nothing is risky. */
export function riskSummary(counts: Record<RiskKind, number>): string {
  return RISK_KINDS.filter((k) => counts[k] > 0)
    .map((k) => `${counts[k]} ${RISK_LABEL[k].charAt(0).toLowerCase()}${RISK_LABEL[k].slice(1)}`)
    .join(", ");
}

// ---------------------------------------------------------------------------
// Call-out call list (CHF3)

export const CALL_OUTCOMES = ["no_answer", "left_message", "declined", "said_yes"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const CALL_OUTCOME_LABEL: Record<CallOutcome, string> = {
  no_answer: "No answer",
  left_message: "Left message",
  declined: "Declined",
  said_yes: "Said yes",
};

export const CallOutcomeInput = z.object({
  scribeId: id,
  outcome: z.enum(CALL_OUTCOMES),
  note: patientSafe(z.string().trim().max(200)).optional(),
});
export type CallOutcomeInput = z.infer<typeof CallOutcomeInput>;

export const CallListEntry = z.object({
  scribeId: id,
  name: z.string(),
  /** Smart Assign order (1 = best). */
  rank: z.number(),
  eligible: z.boolean(),
  why: z.string().nullable(),
  reasons: z.array(z.string()),
  phone: z.string().nullable(),
  /** Latest outcome for this Shift, if anyone called them. */
  last: z.object({ outcome: z.enum(CALL_OUTCOMES), at: z.string(), byName: z.string(), note: z.string().nullable() }).nullable(),
});
export type CallListEntry = z.infer<typeof CallListEntry>;

export const CallList = z.object({
  shiftId: id,
  label: z.string(),
  status: z.enum(["assigned", "open", "cancelled"]),
  entries: z.array(CallListEntry),
});
export type CallList = z.infer<typeof CallList>;

/** "Hi Drew, can you cover Thu, Dec 18 · 8:00 AM to 4:00 PM · Dr. Okafor? Reply here." */
export function callListText(firstName: string, label: string): string {
  return `Hi ${firstName}, can you cover ${label}? Please reply to let me know.`;
}

// ---------------------------------------------------------------------------
// Shift confirmations (SEC3)

export const ConfirmShiftsInput = z.object({ shiftIds: z.array(id).max(60).optional() });
export type ConfirmShiftsInput = z.infer<typeof ConfirmShiftsInput>;

export const ConfirmableShift = z.object({
  id,
  startsAt: z.string(),
  endsAt: z.string(),
  timezone: z.string(),
  providerName: z.string(),
  siteName: z.string(),
  confirmedAt: z.string().nullable(),
});
export type ConfirmableShift = z.infer<typeof ConfirmableShift>;

export const PortalConfirmations = z.object({
  on: z.boolean(),
  daysAhead: z.number(),
  shifts: z.array(ConfirmableShift),
});
export type PortalConfirmations = z.infer<typeof PortalConfirmations>;

/** Coverage: assigned Shifts close at hand that the Scribe hasn't confirmed. */
export const UnconfirmedShift = RiskShift.omit({ risks: true });
export type UnconfirmedShift = z.infer<typeof UnconfirmedShift>;
