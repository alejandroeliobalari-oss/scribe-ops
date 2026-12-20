/**
 * Coverage: tools for filling Open Shifts (workstream 4, docs/adr/0015). Smart assign ranking,
 * the escalation ladder, incentive suggestions, Fair First Claim, Shift Swaps, the Standby list
 * and pairing preferences. Pure code shared by web and api; the API loads the facts.
 */
import { z } from "zod";
import { ShiftWarning, type ShiftWarningKind } from "./activity";
import { formatIncentive } from "./domain";
import { addDays, weekdayOf } from "./schedule";
import { commutePoints, FLOAT_BOOST } from "./shift-tools";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const HOUR = 3_600_000;

// ---------------------------------------------------------------------------
// Settings > Coverage

export const CoverageSettings = z.object({
  escalationOn: z.boolean(),
  reannounceAfterHours: z.number().int().min(1).max(336),
  alertChiefAfterHours: z.number().int().min(1).max(336),
  urgentWithinHours: z.number().int().min(1).max(336),
  /** null = no cap. */
  fairClaimLimit: z.number().int().min(1).max(50).nullable(),
  fairClaimBonusOnly: z.boolean(),
  digestOn: z.boolean(),
  digestHour: z.number().int().min(0).max(23),
  digestDays: z.number().int().min(1).max(14),
  standbyOn: z.boolean(),
  swapsOn: z.boolean(),
  callOutsOn: z.boolean(),
  /** Minutes the Chief Scribe has to answer a call-out before the Scribe attests and it posts. */
  callOutPromptMinutes: z.number().int().min(5).max(720),
  /** Pickup Waitlist (OPE6): minutes waitlisted Scribes have a reopened Shift to themselves. */
  waitlistHoldMinutes: z.number().int().min(5).max(720).default(60),
});
export type CoverageSettings = z.infer<typeof CoverageSettings>;

export const DEFAULT_COVERAGE_SETTINGS: CoverageSettings = {
  escalationOn: true,
  reannounceAfterHours: 24,
  alertChiefAfterHours: 48,
  urgentWithinHours: 48,
  fairClaimLimit: 3,
  fairClaimBonusOnly: true,
  digestOn: false,
  digestHour: 7,
  digestDays: 7,
  standbyOn: true,
  swapsOn: true,
  callOutsOn: true,
  callOutPromptMinutes: 30,
  waitlistHoldMinutes: 60,
};

// ---------------------------------------------------------------------------
// Smart assign (SCH8): rank who to put on a Shift.

/** Warnings that rule a Scribe out of a suggestion (a manager can still assign by hand). */
export const EXCLUDING_WARNINGS: readonly ShiftWarningKind[] = ["conflict", "time_off", "after_last_day", "closed", "rule_block"];

export const PairPref = z.enum(["preferred", "avoid"]);
export type PairPref = z.infer<typeof PairPref>;

/** Everything Smart assign knows about one Scribe for one Shift. */
export interface CandidateFacts {
  scribeId: string;
  name: string;
  /** In Training, On Probation or inactive. */
  blocked: "in_training" | "on_probation" | "inactive" | null;
  warnings: ShiftWarning[];
  pref: PairPref | null;
  /** Shifts with this Provider in the last 180 days. */
  pairCount: number;
  trainedAtSite: boolean;
  onStandby: boolean;
  /** Hours already scheduled in the Shift's Sunday-to-Saturday week. */
  weekHours: number;
  /** Division the Scribe mostly works in (recent Shifts); null = unknown. */
  homeDivisionId: string | null;
  /** 0..1 fit with the Scribe's own preferred days, sites and hours (scribe portal); null = none set. */
  preferenceFit?: number | null;
  /** Has a pending Shift Request for this Shift. */
  requested: boolean;
  /** Float Scribe (OPE8): works across Divisions. */
  isFloat?: boolean;
  /** Miles from home ZIP centre to the Site (PRO7); null = unknown. */
  commuteMiles?: number | null;
  /** Turned on "I want more hours" for the Shift's date (SCR2, docs/adr/0049). */
  wantsMoreHours?: boolean;
}

/** What Smart assign knows about the Shift being filled. */
export interface RankContext {
  providerName: string;
  divisionId: string | null;
  /** Starts within COMMUTE_SAME_DAY_HOURS: distance from home counts (PRO7). */
  sameDay?: boolean;
}

export const Candidate = z.object({
  scribeId: id,
  name: z.string(),
  score: z.number(),
  /** False when the Scribe shouldn't be suggested; `why` says why. */
  eligible: z.boolean(),
  why: z.string().nullable(),
  /** Short reasons for the score, best first. */
  reasons: z.array(z.string()),
  warnings: z.array(ShiftWarning),
  pref: PairPref.nullable(),
  pairCount: z.number(),
  onStandby: z.boolean(),
  /** From a Division other than the Shift's Provider (cross-division borrowing). */
  otherDivision: z.boolean(),
  /** Asked for more hours in the portal (SCR2): shown first, with a badge. */
  wantsMoreHours: z.boolean().optional(),
});
export type Candidate = z.infer<typeof Candidate>;

const BLOCK_TEXT = { in_training: "In training", on_probation: "On probation", inactive: "Inactive" } as const;

/** Smart Assign points for a Scribe who asked for more hours (SCR2): enough to lead an otherwise even list. */
export const MORE_HOURS_BOOST = 25;

/** Score one Scribe for a Shift. Higher is better; ineligible Scribes still get a score so the list can show them last. */
export function scoreCandidate(f: CandidateFacts, ctx: RankContext): Candidate {
  const reasons: [number, string][] = [];
  let why: string | null = null;
  if (f.blocked) why = BLOCK_TEXT[f.blocked];
  else if (f.pref === "avoid") why = `Do not pair with ${ctx.providerName}`;
  else {
    const hard = f.warnings.find((w) => EXCLUDING_WARNINGS.includes(w.kind));
    if (hard) why = hard.message;
  }
  if (f.requested) reasons.push([15, "Asked for it"]);
  if (f.pref === "preferred") reasons.push([40, `${ctx.providerName}'s preferred scribe`]);
  if (f.pairCount > 0) reasons.push([Math.min(f.pairCount, 10) * 3, `Worked with ${ctx.providerName} ${f.pairCount}×`]);
  reasons.push(f.trainedAtSite ? [15, "Trained at this site"] : [-10, "Not trained at this site"]);
  if (f.onStandby) reasons.push([12, "On standby that day"]);
  if (f.preferenceFit != null && f.preferenceFit > 0) reasons.push([Math.round(f.preferenceFit * 15), "Fits their preferred days and hours"]);
  const overtime = f.warnings.some((w) => w.kind === "overtime_week" || w.kind === "overtime_day");
  if (overtime) reasons.push([-30, "Would go over overtime"]);
  if (f.weekHours > 0) reasons.push([-Math.round(f.weekHours / 4), `${Math.round(f.weekHours)} h that week`]);
  const otherDivision = !!ctx.divisionId && !!f.homeDivisionId && f.homeDivisionId !== ctx.divisionId;
  if (ctx.divisionId && f.homeDivisionId === ctx.divisionId) reasons.push([5, "Usually works this division"]);
  const commute = commutePoints(f.commuteMiles, !!ctx.sameDay);
  if (commute) reasons.push(commute);
  if (f.isFloat) reasons.push([0, "Float scribe"]);
  // SCR2: chiefs see Scribes who asked for more hours first, unless it would mean overtime.
  if (f.wantsMoreHours && !overtime) reasons.push([MORE_HOURS_BOOST, "Wants more hours"]);
  const score = reasons.reduce((s, [n]) => s + n, 0);
  return {
    scribeId: f.scribeId,
    name: f.name,
    score,
    eligible: why === null,
    why,
    reasons: reasons.sort((a, b) => Math.abs(b[0]) - Math.abs(a[0])).map(([, r]) => r),
    warnings: f.warnings,
    pref: f.pref,
    pairCount: f.pairCount,
    onStandby: f.onStandby,
    otherDivision,
    wantsMoreHours: !!f.wantsMoreHours,
  };
}

/**
 * Eligible Scribes first, best score first; ties by name. Float Scribes (OPE8) jump ahead when
 * none of the Division's own Scribes (those who usually work it) can take the Shift.
 */
export function rankCandidates(facts: CandidateFacts[], ctx: RankContext): Candidate[] {
  const scored = facts.map((f) => scoreCandidate(f, ctx));
  const ownPoolFree = scored.some((c, i) => c.eligible && !facts[i]!.isFloat && !!ctx.divisionId && facts[i]!.homeDivisionId === ctx.divisionId);
  if (ctx.divisionId && !ownPoolFree) {
    scored.forEach((c, i) => {
      if (!facts[i]!.isFloat || !c.eligible) return;
      c.score += FLOAT_BOOST;
      c.reasons = ["Float scribe: this division's own scribes can't take it", ...c.reasons.filter((r) => r !== "Float scribe")];
    });
  }
  return scored
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score || a.name.localeCompare(b.name));
}

/** The Division a Scribe mostly works in, from Shift counts per Division; null when there are none. */
export function homeDivision(counts: Map<string, number>): string | null {
  let best: string | null = null;
  let n = 0;
  for (const [div, c] of counts) if (c > n || (c === n && best !== null && div < best)) [best, n] = [div, c];
  return best;
}

// ---------------------------------------------------------------------------
// Escalation ladder (OPE1)

export type EscalationStep = "reannounced" | "chief_alerted";

/**
 * Which ladder steps are due for an Open Shift. Re-announce once it has been open
 * reannounceAfterHours, alert the Chief Scribe once alertChiefAfterHours; when the Shift starts
 * within urgentWithinHours re-announce at once, and alert the chief within a day of it.
 */
export function escalationDue(
  s: { openedAt: string | null; startsAt: string },
  now: number,
  set: Pick<CoverageSettings, "reannounceAfterHours" | "alertChiefAfterHours" | "urgentWithinHours">,
  done: ReadonlySet<EscalationStep>,
): EscalationStep[] {
  const toStart = (Date.parse(s.startsAt) - now) / HOUR;
  if (toStart <= 0) return [];
  const open = s.openedAt ? (now - Date.parse(s.openedAt)) / HOUR : 0;
  const due: EscalationStep[] = [];
  if (!done.has("reannounced") && (open >= set.reannounceAfterHours || toStart <= set.urgentWithinHours)) due.push("reannounced");
  if (!done.has("chief_alerted") && (open >= set.alertChiefAfterHours || toStart <= Math.min(24, set.urgentWithinHours))) due.push("chief_alerted");
  return due;
}

/** "Starts in 5 h" urgency band for the gaps board. */
export function urgency(startsAt: string, now: number): "today" | "soon" | "later" {
  const h = (Date.parse(startsAt) - now) / HOUR;
  if (h <= 24) return "today";
  if (h <= 72) return "soon";
  return "later";
}

// ---------------------------------------------------------------------------
// Incentive suggestions (OPE8)

export interface FilledShift {
  siteId: string;
  startsAt: string;
  openedAt: string;
  filledAt: string;
  incentiveCents: number | null;
}

export interface IncentiveSuggestion {
  /** null = a bonus doesn't look needed. */
  cents: number | null;
  reason: string;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const roundTo5Dollars = (cents: number) => Math.max(500, Math.round(cents / 500) * 500);

/**
 * Suggest a Shift Incentive from how long similar Shifts (same Site when there are enough, else
 * all) took to fill, and what bonuses filled them in time. Never above what worked before, and
 * nothing when the Shift already has at least that much.
 */
export function suggestIncentive(
  target: { siteId: string; startsAt: string; incentiveCents: number | null },
  history: FilledShift[],
  now: number,
): IncentiveSuggestion | null {
  const lead = (Date.parse(target.startsAt) - now) / HOUR;
  if (lead <= 0) return null;
  const sameSite = history.filter((h) => h.siteId === target.siteId);
  const pool = sameSite.length >= 3 ? sameSite : history;
  const where = pool === sameSite ? "at this site" : "lately";
  const hours = (h: FilledShift) => (Date.parse(h.filledAt) - Date.parse(h.openedAt)) / HOUR;
  const plain = pool.filter((h) => !h.incentiveCents);
  const paid = pool.filter((h) => h.incentiveCents && hours(h) <= lead);

  let out: IncentiveSuggestion;
  if (plain.length >= 3 && median(plain.map(hours)) <= lead / 2) {
    return { cents: null, reason: `Shifts ${where} fill in about ${Math.round(median(plain.map(hours)))} h without a bonus` };
  } else if (paid.length >= 2) {
    const cents = roundTo5Dollars(median(paid.map((h) => h.incentiveCents!)));
    out = { cents, reason: `${formatIncentive(cents)} filled ${paid.length} similar shifts ${where} in time` };
  } else {
    // Not enough history: a small default that grows as the Shift gets closer.
    const cents = lead <= 24 ? 5000 : lead <= 72 ? 2500 : 1500;
    out = { cents, reason: lead <= 24 ? "Starts within a day" : lead <= 72 ? "Starts within 3 days" : "Not enough history yet: a small bonus to start" };
  }
  if (target.incentiveCents && out.cents && target.incentiveCents >= out.cents) return null;
  return out;
}

// ---------------------------------------------------------------------------
// Fair First Claim (OPE6)

/** Sunday (YYYY-MM-DD) of a Site-local date's Sunday-to-Saturday week. */
export const weekOf = (localDate: string) => addDays(localDate, -weekdayOf(localDate));

/** True when one more First Claim this week would go over the cap. */
export function overFairClaim(
  set: Pick<CoverageSettings, "fairClaimLimit" | "fairClaimBonusOnly">,
  claimsThisWeek: { hadIncentive: boolean }[],
  shiftHasIncentive: boolean,
): boolean {
  if (set.fairClaimLimit === null) return false;
  if (set.fairClaimBonusOnly && !shiftHasIncentive) return false;
  const counted = set.fairClaimBonusOnly ? claimsThisWeek.filter((c) => c.hadIncentive) : claimsThisWeek;
  return counted.length >= set.fairClaimLimit;
}

export function fairClaimMessage(set: Pick<CoverageSettings, "fairClaimLimit" | "fairClaimBonusOnly">): string {
  const n = set.fairClaimLimit ?? 0;
  const what = set.fairClaimBonusOnly ? `bonus shift${n === 1 ? "" : "s"}` : `shift${n === 1 ? "" : "s"}`;
  return `You've claimed ${n} ${what} this week, the most anyone can, so others get a turn. Shifts in other weeks are still open to you.`;
}

// ---------------------------------------------------------------------------
// Views and inputs

export const CoverageLogKind = z.enum(["announced", "reannounced", "chief_alerted", "standby_pinged", "call_out"]);
export type CoverageLogKind = z.infer<typeof CoverageLogKind>;
export const COVERAGE_LOG_LABEL: Record<CoverageLogKind, string> = {
  announced: "Announced",
  reannounced: "Re-announced",
  chief_alerted: "Chief alerted",
  standby_pinged: "Standby asked",
  call_out: "Call-out",
};

/** One unfilled Shift on the Coverage board (SCH7). */
export const CoverageGap = z.object({
  id,
  providerId: id,
  providerName: z.string(),
  divisionId: id.nullable(),
  divisionName: z.string().nullable(),
  siteId: id,
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  openedAt: z.string().nullable(),
  fillMode: z.enum(["request", "first_claim"]),
  incentiveCents: z.number().nullable(),
  /** Set when a Scribe Posted it for time off and still holds it. */
  postedBy: z.string().nullable(),
  requestCount: z.number(),
  urgency: z.enum(["today", "soon", "later"]),
  /** OPE9: what was done and when, newest first. */
  history: z.array(z.object({ kind: CoverageLogKind, at: z.string(), by: z.string().nullable() })),
  suggestion: z.object({ cents: z.number().nullable(), reason: z.string() }).nullable(),
  /** Best eligible candidate, for a one-click assign. */
  best: z.object({ scribeId: id, name: z.string(), reasons: z.array(z.string()) }).nullable(),
  /** Already over: it went unfilled (only in a custom range that reaches into the past). */
  past: z.boolean().optional(),
});
export type CoverageGap = z.infer<typeof CoverageGap>;

export const CoverageBoard = z.object({
  from: isoDate,
  to: isoDate,
  /** How many days ahead the board looks (see COVERAGE_RANGE); null for a custom From–To range. */
  days: z.number().int().nullable().optional(),
  gaps: z.array(CoverageGap),
  /** More gaps exist in the range than the board lists (it lists the soonest first). */
  truncated: z.boolean().optional(),
  /** Standby Scribes per date in the window. */
  standby: z.record(z.string(), z.array(z.object({ scribeId: id, name: z.string() }))),
  /** Shift Swaps waiting for a manager. */
  swapsAwaiting: z.number(),
});
export type CoverageBoard = z.infer<typeof CoverageBoard>;

export const PairingRow = z.object({
  scribeId: id,
  name: z.string(),
  /** Shifts together in the last 180 days, and the most recent. */
  count: z.number(),
  last: z.string().nullable(),
  pref: PairPref.nullable(),
  note: z.string().nullable(),
});
export type PairingRow = z.infer<typeof PairingRow>;

export const PairPrefInput = z.object({
  scribeId: id,
  /** null removes the preference. */
  kind: PairPref.nullable(),
  note: z.string().trim().max(200).nullable().optional(),
});
export type PairPrefInput = z.infer<typeof PairPrefInput>;

export const DraftRow = z.object({
  id,
  shiftId: id,
  scribeId: id,
  scribeName: z.string(),
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  score: z.number(),
  reasons: z.array(z.string()),
  createdAt: z.string(),
});
export type DraftRow = z.infer<typeof DraftRow>;

export const AutoDraftInput = z.object({ weekStart: isoDate });
export const DraftDecisionInput = z.object({ ids: z.array(id).min(1).max(200), approve: z.boolean() });

export const SwapStatus = z.enum(["awaiting_partner", "awaiting_manager", "approved", "declined", "denied", "withdrawn", "expired"]);
export type SwapStatus = z.infer<typeof SwapStatus>;

const SwapShift = z.object({ id, providerName: z.string(), siteName: z.string(), siteTimezone: z.string(), startsAt: z.string(), endsAt: z.string() });

export const SwapView = z.object({
  id,
  status: SwapStatus,
  from: z.object({ scribeId: id, name: z.string(), shift: SwapShift }),
  to: z.object({ scribeId: id, name: z.string(), shift: SwapShift }),
  note: z.string().nullable(),
  createdAt: z.string(),
  /** Shift Warnings for each Scribe taking the other's Shift (manager view). */
  warnings: z.object({ from: z.array(ShiftWarning), to: z.array(ShiftWarning) }).optional(),
});
export type SwapView = z.infer<typeof SwapView>;

export const SwapInput = z.object({
  myShiftId: id,
  theirShiftId: id,
  note: z.string().trim().max(300).optional(),
});

/** A colleague's Shift a Scribe could offer to swap for. */
export const SwapOption = SwapShift.extend({ scribeId: id, scribeName: z.string() });
export type SwapOption = z.infer<typeof SwapOption>;

export const StandbyInput = z.object({ dates: z.array(isoDate).max(31) });

export const CallOutInput = z.object({
  /** Optional short reason. Never health details (docs/adr/0004). */
  reason: z.string().trim().max(300).optional(),
});

/** The Scribe confirms they told their Chief Scribe and the Provider (both required). */
export const AttestInput = z.object({ toldChief: z.literal(true), toldProvider: z.literal(true) });

export const CallOutStatus = z.enum(["awaiting_chief", "approved", "attested", "denied", "withdrawn"]);
export type CallOutStatus = z.infer<typeof CallOutStatus>;

export const CallOutView = z.object({
  id,
  scribeId: id,
  scribeName: z.string(),
  shiftId: id,
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  date: isoDate,
  reason: z.string().nullable(),
  status: CallOutStatus,
  createdAt: z.string(),
  /** When the Scribe may attest instead of waiting for the chief. */
  attestFrom: z.string(),
  decidedBy: z.string().nullable(),
});
export type CallOutView = z.infer<typeof CallOutView>;

/** The next `days` dates from `today`, for the standby picker. */
export function nextDates(today: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDays(today, i));
}

/** How far ahead the Coverage page looks: two weeks unless the manager picks another range. */
export const COVERAGE_RANGE = { defaultDays: 14, minDays: 1, maxDays: 90 } as const;

/** Ready-made ranges for the Coverage page's picker. */
export const COVERAGE_RANGE_PRESETS = [
  { days: 7, label: "Next week" },
  { days: 14, label: "Next 2 weeks" },
  { days: 28, label: "Next 4 weeks" },
  { days: 56, label: "Next 8 weeks" },
  { days: 90, label: "Next 3 months" },
] as const;

/** A days value from a query string or input, clamped to the allowed range; the default when missing or invalid. */
export function coverageDays(raw: unknown): number {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return COVERAGE_RANGE.defaultDays;
  return Math.min(COVERAGE_RANGE.maxDays, Math.max(COVERAGE_RANGE.minDays, Math.round(n)));
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: unknown): v is string => typeof v === "string" && ISO_DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** The dates the Coverage board covers, inclusive. `days` is null for a custom From–To range. */
export interface CoverageWindow {
  from: string;
  to: string;
  days: number | null;
}

/**
 * The board's window: a custom From–To range (past or future, at most COVERAGE_RANGE.maxDays
 * long, swapped if backwards) when both dates are valid, else `days` ahead from today.
 */
export function coverageWindow(q: { days?: unknown; from?: unknown; to?: unknown }, today: string): CoverageWindow {
  if (validDate(q.from) && validDate(q.to)) {
    let [from, to] = q.from <= q.to ? [q.from, q.to] : [q.to, q.from];
    if (addDays(from, COVERAGE_RANGE.maxDays) < to) to = addDays(from, COVERAGE_RANGE.maxDays);
    return { from, to, days: null };
  }
  const days = coverageDays(q.days);
  return { from: today, to: addDays(today, days), days };
}

/** Plain words for a range, e.g. "the next 2 weeks", "the next 10 days", "the next 3 months". */
export function coverageRangeWords(days: number): string {
  if (days === 1) return "the next day";
  if (days === 90) return "the next 3 months";
  if (days % 7 === 0) return days === 7 ? "the next week" : `the next ${days / 7} weeks`;
  return `the next ${days} days`;
}
