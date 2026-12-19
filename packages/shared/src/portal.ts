/**
 * Scribe portal extras (workstream 5): preferences, profile, prep card, hours, training,
 * reliability stats, kudos, recurring unavailability, blackout dates and time off rules.
 * Pure code and schemas shared by web, api and the future phone apps (docs/adr/0009).
 */
import { z } from "zod";
import { addDays, weekdayOf, zonedParts } from "./schedule";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

// ---------------------------------------------------------------------------
// Preferred days, sites and hours (POR3). Workstream 4's smart assign reads these.

export const ScribePreferences = z.object({
  /** Weekdays the Scribe likes to work, 0 = Sunday. Empty = no preference. */
  days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  /** Sites the Scribe likes to work at. Empty = any. */
  siteIds: z.array(id).max(50).default([]),
  /** Earliest start they'd like, Site-local "HH:MM". */
  earliestStart: hhmm.nullable().default(null),
  /** Latest end they'd like, Site-local "HH:MM". */
  latestEnd: hhmm.nullable().default(null),
  /** Hours a week they'd like at most (their own wish, not the overtime limit). */
  maxHoursPerWeek: z.number().int().min(1).max(80).nullable().default(null),
  /** Short free note, e.g. "Prefer mornings during the semester". Never patient information. */
  note: z.string().trim().max(200).nullable().default(null),
});
export type ScribePreferences = z.infer<typeof ScribePreferences>;
export const EMPTY_PREFERENCES: ScribePreferences = ScribePreferences.parse({});

/** Reads a stored JSON value safely: anything unreadable is no preference. */
export function parsePreferences(raw: unknown): ScribePreferences {
  const value = typeof raw === "string" ? safeJson(raw) : raw;
  const r = ScribePreferences.safeParse(value ?? {});
  return r.success ? r.data : EMPTY_PREFERENCES;
}
function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export interface FitShift {
  startsAt: string;
  endsAt: string;
  siteId: string;
  siteTimezone: string;
}

export interface PreferenceFit {
  /** 1 = matches everything the Scribe stated (or they stated nothing), 0 = matches nothing. */
  score: number;
  /** What doesn't match, in plain words, e.g. "Not a preferred day". */
  misses: string[];
  /** True when the Scribe stated at least one preference. */
  stated: boolean;
}

/**
 * How well a Shift matches a Scribe's stated preferences. Pure; used for the portal's
 * "Fits your preferences" badge and exported for workstream 4's ranking.
 */
export function preferenceFit(p: ScribePreferences, s: FitShift): PreferenceFit {
  const checks: [boolean, string][] = [];
  const start = zonedParts(s.startsAt, s.siteTimezone);
  const end = zonedParts(s.endsAt, s.siteTimezone);
  if (p.days.length) checks.push([p.days.includes(weekdayOf(start.date)), "Not a preferred day"]);
  if (p.siteIds.length) checks.push([p.siteIds.includes(s.siteId), "Not a preferred site"]);
  if (p.earliestStart) checks.push([start.time >= p.earliestStart, `Starts before ${p.earliestStart}`]);
  if (p.latestEnd) {
    // An overnight Shift ends the next day: always later than the wished end.
    const endsLate = end.date > start.date || end.time > p.latestEnd;
    checks.push([!endsLate, `Ends after ${p.latestEnd}`]);
  }
  if (!checks.length) return { score: 1, misses: [], stated: false };
  const misses = checks.filter(([ok]) => !ok).map(([, m]) => m);
  return { score: (checks.length - misses.length) / checks.length, misses, stated: true };
}

// ---------------------------------------------------------------------------
// Edit my own profile (POR5).

export const PortalProfileInput = z.object({
  phone: z.string().trim().max(40).nullable(),
  personalEmail: z.string().trim().email().max(200).nullable(),
  /** Hide my phone from other Scribes in the portal directory (docs/adr/0023). Left out = unchanged. */
  phoneHidden: z.boolean().optional(),
});
export type PortalProfileInput = z.infer<typeof PortalProfileInput>;

export const PortalProfile = PortalProfileInput.extend({
  name: z.string(),
  workEmail: z.string(),
  preferences: ScribePreferences,
  /** The private calendar feed URL, or null until the Scribe turns it on (POR1). */
  calendarFeedUrl: z.string().nullable(),
});
export type PortalProfile = z.infer<typeof PortalProfile>;

// ---------------------------------------------------------------------------
// Site info (POR9) and the prep card for the next Shift (POR2).

export const SiteInfo = z.object({
  address: z.string().nullable(),
  /** Which door to use, where to check in. */
  entrance: z.string().nullable(),
  parking: z.string().nullable(),
  /** Clinic contact, e.g. "Front desk: Maria, 555-0100". */
  clinicContact: z.string().nullable(),
  /** The EHR used there, e.g. "Epic". */
  ehr: z.string().nullable(),
  /** Badge notes (SCR4): where to get or show a badge. */
  badge: z.string().nullable().optional(),
});
export type SiteInfo = z.infer<typeof SiteInfo>;
export const SITE_INFO_FIELDS = ["entrance", "parking", "badge", "clinicContact", "ehr"] as const;
export const SITE_INFO_LABEL: Record<(typeof SITE_INFO_FIELDS)[number] | "address", string> = {
  address: "Address",
  entrance: "Entrance",
  parking: "Parking",
  badge: "Badge",
  clinicContact: "Clinic contact",
  ehr: "Electronic health record (EHR)",
};

export const PrepCard = z.object({
  shiftId: id,
  /** For the Provider's handoff tips (POR1, docs/adr/0027). */
  providerId: id.optional(),
  startsAt: z.string(),
  endsAt: z.string(),
  providerName: z.string(),
  specialty: z.string().nullable(),
  language: z.string().nullable(),
  genderPreference: z.enum(["female", "male"]).nullable(),
  precharted: z.boolean(),
  /** Virtual (remote) Shift (SCH6): no site to go to. */
  remote: z.boolean().optional(),
  postNote: z.string().nullable(),
  siteName: z.string(),
  siteTimezone: z.string(),
  site: SiteInfo,
  /** updated: changed since my last shift with this Provider (PRO3, provider_tools flag). */
  documents: z.array(z.object({ id, fileName: z.string(), sizeBytes: z.number(), updated: z.boolean().optional() })),
  /** The Provider's preference sheet in 5 points, once a chief approved it (CHF5, docs/adr/0048). */
  preferencePoints: z.array(z.string()).optional(),
});
export type PrepCard = z.infer<typeof PrepCard>;

// ---------------------------------------------------------------------------
// Hours this week and pay period (POR4).

export const PAY_PERIOD_LENGTHS = [7, 14] as const;

/** The pay period containing `date`, given its length and any one period's first day. */
export function payPeriodOf(date: string, anchor: string, lengthDays: number): { start: string; end: string } {
  const diff = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / 86_400_000);
  const offset = ((diff % lengthDays) + lengthDays) % lengthDays;
  const start = addDays(date, -offset);
  return { start, end: addDays(start, lengthDays - 1) };
}

export const PortalHours = z.object({
  week: z.object({ start: isoDate, end: isoDate, hours: z.number(), worked: z.number(), limit: z.number() }),
  payPeriod: z.object({ start: isoDate, end: isoDate, hours: z.number(), worked: z.number() }),
});
export type PortalHours = z.infer<typeof PortalHours>;

// ---------------------------------------------------------------------------
// Training progress (POR7), reliability stats (POR10) and kudos (POR11).

export const TrainingProgress = z.object({
  inTraining: z.boolean(),
  soloFrom: isoDate.nullable(),
  /** Shifts already worked before the Solo From date (shadow shifts). */
  shadowDone: z.number(),
  /** Shifts still scheduled before the Solo From date. */
  shadowScheduled: z.number(),
  sitesTrained: z.array(z.string()),
});
export type TrainingProgress = z.infer<typeof TrainingProgress>;

export const RELIABILITY_DAYS = 90;
export const ReliabilityStats = z.object({
  days: z.number(),
  worked: z.number(),
  hours: z.number(),
  pickedUp: z.number(),
  covered: z.number(),
  timeOffRequests: z.number(),
  callOuts: z.number(),
  kudos: z.number(),
});
export type ReliabilityStats = z.infer<typeof ReliabilityStats>;

export const KudosInput = z.object({
  scribeId: id,
  shiftId: id.nullable().optional(),
  /** A short thank-you. Never patient information (docs/adr/0004). */
  message: z.string().trim().min(1).max(280),
});
export type KudosInput = z.infer<typeof KudosInput>;

export const KudosView = z.object({
  id,
  fromName: z.string(),
  message: z.string(),
  shiftLabel: z.string().nullable(),
  createdAt: z.string(),
  /** A colleague's shout-out (SCR5) rather than a manager's thank-you. */
  peer: z.boolean().optional(),
});
export type KudosView = z.infer<typeof KudosView>;

// ---------------------------------------------------------------------------
// Recurring unavailability (OFF6): "every Tuesday after 3 pm". Information only: it shows
// on the admin calendar and as a Shift Warning, and never blocks anything.

export const RecurringUnavailabilityInput = z
  .object({
    weekday: z.number().int().min(0).max(6),
    /** Site-local; null with endTime null = the whole day. */
    startTime: hhmm.nullable(),
    endTime: hhmm.nullable(),
    note: z.string().trim().max(120).nullable().optional(),
  })
  .refine((u) => !u.startTime || !u.endTime || u.startTime < u.endTime, { message: "End must be after start", path: ["endTime"] });
export type RecurringUnavailabilityInput = z.infer<typeof RecurringUnavailabilityInput>;

export interface WeeklyUnavailable {
  weekday: number;
  startTime: string | null;
  endTime: string | null;
}
export const RecurringUnavailability = z.object({
  id,
  scribeId: id,
  weekday: z.number(),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  note: z.string().nullable(),
});
export type RecurringUnavailability = z.infer<typeof RecurringUnavailability>;

const WEEKDAY_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Tuesdays after 15:00", "Mondays 08:00–12:00", "Fridays (all day)". */
export function describeUnavailable(u: WeeklyUnavailable): string {
  const day = `${WEEKDAY_LONG[u.weekday]}s`;
  if (u.startTime && u.endTime) return `${day} ${u.startTime}–${u.endTime}`;
  if (u.startTime) return `${day} after ${u.startTime}`;
  if (u.endTime) return `${day} before ${u.endTime}`;
  return `${day} (all day)`;
}

/** The rule a Shift falls in, if any. Times compare in the Site's local time. */
export function unavailableFor(rules: WeeklyUnavailable[], s: { startsAt: string; endsAt: string; timezone: string }): WeeklyUnavailable | null {
  const a = zonedParts(s.startsAt, s.timezone);
  const b = zonedParts(s.endsAt, s.timezone);
  const endTime = b.date > a.date ? "24:00" : b.time;
  return (
    rules.find((u) => {
      if (u.weekday !== weekdayOf(a.date)) return false;
      const from = u.startTime ?? "00:00";
      const to = u.endTime ?? "24:00";
      return a.time < to && from < endTime;
    }) ?? null
  );
}

// ---------------------------------------------------------------------------
// Blackout dates (OFF3) and time off rules (OFF2, OFF5).

export const BlackoutInput = z
  .object({
    startDate: isoDate,
    endDate: isoDate,
    /** Shown to Scribes, e.g. "Epic go-live" or "Thanksgiving week". */
    label: z.string().trim().min(1).max(80),
    /** Only this Division's Providers; null = everyone. */
    divisionId: id.nullable().optional(),
  })
  .refine((b) => b.endDate >= b.startDate, { message: "End must be on or after start", path: ["endDate"] });
export type BlackoutInput = z.infer<typeof BlackoutInput>;
export const Blackout = z.object({
  id,
  startDate: isoDate,
  endDate: isoDate,
  label: z.string(),
  divisionId: z.string().nullable(),
  divisionName: z.string().nullable(),
});
export type Blackout = z.infer<typeof Blackout>;

/** The first blackout that overlaps [start, end] and applies to one of these Divisions (null = no Division). */
export function blackoutFor<B extends { startDate: string; endDate: string; divisionId: string | null }>(
  blackouts: B[],
  startDate: string,
  endDate: string,
  divisionIds: (string | null)[],
): B | null {
  return (
    blackouts.find(
      (b) => b.startDate <= endDate && b.endDate >= startDate && (b.divisionId === null || divisionIds.includes(b.divisionId)),
    ) ?? null
  );
}

export const TimeOffRules = z.object({
  /** Advance when the first day off is at least this many calendar months away (Ale: 2). */
  advanceNoticeMonths: z.number().int().min(1).max(6),
  /** A Call-out starts within this many days of today: 0 = same day only, 1 = today or tomorrow. */
  callOutDays: z.number().int().min(0).max(3),
  /** Pay period length in days, for the portal's hours (POR4). */
  payPeriodDays: z.union([z.literal(7), z.literal(14)]),
  /** Any pay period's first day; later periods follow on from it. */
  payPeriodAnchor: isoDate,
});
export type TimeOffRules = z.infer<typeof TimeOffRules>;
export const DEFAULT_TIME_OFF_RULES: TimeOffRules = {
  advanceNoticeMonths: 2,
  callOutDays: 1,
  payPeriodDays: 14,
  // A Sunday; with 14 days, periods run Sunday to the second Saturday.
  payPeriodAnchor: "2026-01-04",
};

/** Is `startDate` within the Call-out window from today? */
export function isCallOut(startDate: string, today: string, callOutDays: number): boolean {
  return startDate <= addDays(today, callOutDays);
}

// ---------------------------------------------------------------------------
// Time off impact preview (OFF1): what a request would open and who could cover.

export const CoverageCandidate = z.object({ scribeId: id, name: z.string(), warnings: z.array(z.string()) });
export const ImpactShift = z.object({
  id,
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
  /** Covered already by someone else. */
  coveredBy: z.string().nullable(),
  /** Scribes free to take it (no conflict, no time off, not In Training or On Probation). */
  candidates: z.number(),
  /** The first few, best preference fit first. */
  top: z.array(CoverageCandidate),
});
export type ImpactShift = z.infer<typeof ImpactShift>;

export const TimeOffImpact = z.object({
  kind: z.enum(["advance", "short", "call_out", "leave"]),
  /** Set when the request can't be made, e.g. "loa_required" or "blackout". */
  problem: z.string().nullable(),
  blackout: z.object({ label: z.string(), startDate: isoDate, endDate: isoDate }).nullable(),
  shifts: z.array(ImpactShift),
  /** Shifts nobody is free to take: the ones to worry about. */
  uncoverable: z.number(),
});
export type TimeOffImpact = z.infer<typeof TimeOffImpact>;

export const TimeOffPreviewInput = z.object({
  startDate: isoDate,
  endDate: isoDate,
  /** Partial day (OFF2). */
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(),
  /** A Leave of Absence (OFF4). */
  leave: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Time off on the admin calendar (OFF4).

export const CalendarTimeOff = z.object({
  timeOff: z.array(
    z.object({
      id,
      scribeId: id,
      scribeName: z.string(),
      startDate: isoDate,
      endDate: isoDate,
      kind: z.enum(["advance", "short", "call_out", "leave"]),
      status: z.enum(["finding_coverage", "pending_leave", "approved"]),
    }),
  ),
  unavailable: z.array(RecurringUnavailability.extend({ scribeName: z.string() })),
  blackouts: z.array(Blackout),
});
export type CalendarTimeOff = z.infer<typeof CalendarTimeOff>;

// ---------- Provider needs: language and gender preference ----------

/** What a Provider (or one Shift, overriding it) asks of the Scribe. */
export interface ShiftNeeds {
  language?: string | null;
  genderPreference?: "female" | "male" | null;
}
/** What the directory records about a Scribe, for matching ShiftNeeds. */
export interface ScribeTraits {
  languages?: string[] | null;
  gender?: "female" | "male" | null;
}
export interface NeedsFit {
  /** Every stated need is met. False when there are none is impossible: no needs = fits. */
  fits: boolean;
  /** Needs met, e.g. "Speaks Spanish". */
  matches: string[];
  /** Needs not met, as warning text, e.g. "Provider needs a Spanish speaker". */
  misses: string[];
}

const sameLanguage = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Does this Scribe meet the Shift's language and gender needs? A gender not on file counts
 * as a miss, so the admin checks before assigning. Never blocks by itself: callers decide.
 */
export function needsFit(t: ScribeTraits, n: ShiftNeeds): NeedsFit {
  const matches: string[] = [];
  const misses: string[] = [];
  const lang = n.language?.trim();
  if (lang) {
    if ((t.languages ?? []).some((l) => sameLanguage(l, lang))) matches.push(`Speaks ${lang}`);
    else misses.push(`Provider needs a ${lang} speaker`);
  }
  if (n.genderPreference) {
    if (t.gender === n.genderPreference) matches.push(n.genderPreference === "female" ? "Female scribe" : "Male scribe");
    else misses.push(`Provider prefers a ${n.genderPreference} scribe${t.gender ? "" : " (gender not on file)"}`);
  }
  return { fits: misses.length === 0, matches, misses };
}

/** The Shift's own needs where set, else its Provider's. */
export function effectiveNeeds(shift: ShiftNeeds, provider: ShiftNeeds): ShiftNeeds {
  return { language: shift.language ?? provider.language ?? null, genderPreference: shift.genderPreference ?? provider.genderPreference ?? null };
}
