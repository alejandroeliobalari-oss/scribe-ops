/**
 * Open shift and coverage tools, round two (workstream 2, docs/adr/0026). Pure code shared by
 * web and api: Running Late (OPE3), Follows (OPE5), the Pickup Waitlist (OPE6), Open Reasons
 * (OPE7), Float Scribes (OPE8), Partial Pickups (OPE11), commute distance (PRO7), Site
 * Emergencies (COM1) and Reply YES to claim (COM6). Every feature is behind its own flag.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";

const id = z.string().min(1);

// ---------------------------------------------------------------------------
// OPE3 Running late

/** Minutes a Scribe can say they're late by; 30 means "30 or more". */
export const LATE_MINUTES = [5, 10, 15, 30] as const;
export type LateMinutes = (typeof LATE_MINUTES)[number];

export const RunningLateInput = z.object({
  minutes: z.union([z.literal(5), z.literal(10), z.literal(15), z.literal(30)]),
  /** Also email the Site's Clinic Contacts (those who get coverage emails). */
  tellClinic: z.boolean().default(false),
});
export type RunningLateInput = z.infer<typeof RunningLateInput>;

export const LateNoticeView = z.object({
  id,
  shiftId: id,
  scribeId: id,
  scribeName: z.string(),
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  minutes: z.number(),
  clinicTold: z.boolean(),
  createdAt: z.string(),
});
export type LateNoticeView = z.infer<typeof LateNoticeView>;

/** "about 10 minutes" / "30 minutes or more" */
export function lateText(minutes: number): string {
  return minutes >= 30 ? "30 minutes or more" : `about ${minutes} minutes`;
}

/** A Scribe can say they're running late from this long before the Shift starts until it ends. */
export const LATE_WINDOW_BEFORE_MS = 3 * 3_600_000;
export function canSayLate(s: { startsAt: string; endsAt: string }, now: number): boolean {
  return now >= Date.parse(s.startsAt) - LATE_WINDOW_BEFORE_MS && now < Date.parse(s.endsAt);
}

// ---------------------------------------------------------------------------
// OPE5 Follow a provider or site

export const FollowKind = z.enum(["provider", "site"]);
export type FollowKind = z.infer<typeof FollowKind>;
/** all = every open shift I could pick up; followed = only for Providers and Sites I follow. */
export const OpenShiftAlerts = z.enum(["all", "followed"]);
export type OpenShiftAlerts = z.infer<typeof OpenShiftAlerts>;

export const FollowInput = z.object({ kind: FollowKind, targetId: id, on: z.boolean() });
export type FollowInput = z.infer<typeof FollowInput>;

export const FollowState = z.object({
  alerts: OpenShiftAlerts,
  follows: z.array(z.object({ kind: FollowKind, targetId: id, name: z.string() })),
  options: z.object({
    providers: z.array(z.object({ id, name: z.string() })),
    sites: z.array(z.object({ id, name: z.string() })),
  }),
});
export type FollowState = z.infer<typeof FollowState>;

/** Followers hear about open shifts this far ahead (everyone else: 21 days). */
export const FOLLOWED_NOTICE_DAYS = 60;

/**
 * Whether a Scribe gets the alert for an Open Shift: everyone eligible within the usual window,
 * followers further out; a Scribe who chose "followed" only for Providers and Sites they follow.
 */
export function wantsOpenShiftAlert(p: { alerts: OpenShiftAlerts; follows: boolean; daysAhead: number; usualDays: number }): boolean {
  if (p.follows) return p.daysAhead <= FOLLOWED_NOTICE_DAYS;
  if (p.alerts === "followed") return false;
  return p.daysAhead <= p.usualDays;
}

// ---------------------------------------------------------------------------
// OPE6 Pickup waitlist

/** Minutes the waitlisted Scribes have the Shift to themselves when it reopens. */
export const DEFAULT_WAITLIST_HOLD_MINUTES = 60;

export const WaitlistInfo = z.object({
  /** Scribes still waiting for this Shift. */
  waiting: z.number(),
  /** While set, only waitlisted Scribes can take it. */
  heldUntil: z.string().nullable(),
});
export type WaitlistInfo = z.infer<typeof WaitlistInfo>;

/** Whether the waitlist hold blocks this Scribe from a Shift right now. */
export function heldFrom(hold: { until: string; scribeIds: readonly string[] } | null, scribeId: string, now: number): boolean {
  return !!hold && Date.parse(hold.until) > now && !hold.scribeIds.includes(scribeId);
}

// ---------------------------------------------------------------------------
// OPE7 Why it's open

export const OPEN_REASONS = ["time_off", "call_out", "departure", "new_provider", "other"] as const;
export const OpenReason = z.enum(OPEN_REASONS);
export type OpenReason = z.infer<typeof OpenReason>;
export const OPEN_REASON_LABEL: Record<OpenReason, string> = {
  time_off: "Time off",
  call_out: "Call-out",
  departure: "Departure",
  new_provider: "New provider",
  other: "Other",
};
/** How {{open.reason}} reads in an email: "...doesn't have a scribe because of <phrase>". */
export const OPEN_REASON_PHRASE: Record<OpenReason, string> = {
  time_off: "the scheduled scribe's time off",
  call_out: "a scribe call-out",
  departure: "a scribe leaving",
  new_provider: "a new schedule",
  other: "a schedule change",
};
export const OpenReasonInput = z.object({ reason: OpenReason.nullable() });

/** A Provider counts as new for this long after they were added. */
export const NEW_PROVIDER_DAYS = 60;

export interface OpenReasonFacts {
  /** Set by a manager; always wins. */
  manual?: OpenReason | null;
  /** The Shift is covered for a Time Off Request, and whether that request was a Call-out. */
  timeOff?: { callOut: boolean } | null;
  /** A Call-out names this Shift. */
  callOut?: boolean;
  /** An approved Drop Request opened it. */
  drop?: { callOut: boolean } | null;
  /** The Weekly Pattern's regular Scribe leaves (Last Day Available) before this Shift. */
  regularLeftBefore?: boolean;
  /** The Provider was added less than NEW_PROVIDER_DAYS before the Shift. */
  newProvider?: boolean;
}

/** Why a Shift is open, from what Roster knows; "other" when nothing explains it. */
export function deriveOpenReason(f: OpenReasonFacts): OpenReason {
  if (f.manual) return f.manual;
  if (f.callOut || f.timeOff?.callOut || f.drop?.callOut) return "call_out";
  if (f.timeOff || f.drop) return "time_off";
  if (f.regularLeftBefore) return "departure";
  if (f.newProvider) return "new_provider";
  return "other";
}

export const OpenReasonCounts = z.object({
  from: z.string(),
  to: z.string(),
  total: z.number(),
  counts: z.array(z.object({ reason: OpenReason, label: z.string(), n: z.number(), filled: z.number() })),
});
export type OpenReasonCounts = z.infer<typeof OpenReasonCounts>;

// ---------------------------------------------------------------------------
// OPE11 Partial pickups

export const PartialPickupInput = z.object({ startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }) });
export type PartialPickupInput = z.infer<typeof PartialPickupInput>;
/** Shortest part a Scribe can offer to take. */
export const PARTIAL_MIN_MINUTES = 120;

// ---------------------------------------------------------------------------
// PRO7 Commute-aware suggestions

/** US ZIP only (5 digits); nothing more precise is kept. */
export const HomeZip = z.string().trim().regex(/^\d{5}$/, "Enter a 5-digit ZIP code");

/** Straight-line distance in miles between two points (haversine). */
export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 3958.8;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A gap starting within this many hours is "same day" for commute ranking. */
export const COMMUTE_SAME_DAY_HOURS = 24;

/**
 * Smart assign points for distance from home (ZIP centre) to the Site. Only same-day gaps get
 * points (who can get there soonest); otherwise the distance is shown for information.
 */
export function commutePoints(miles: number | null | undefined, sameDay: boolean): [number, string] | null {
  if (miles == null) return null;
  const m = Math.round(miles);
  const text = m <= 1 ? "Lives near the site" : `About ${m} mi from the site`;
  if (!sameDay) return [0, text];
  if (miles <= 10) return [12, text];
  if (miles <= 25) return [5, text];
  if (miles > 40) return [-10, text];
  return [0, text];
}

// ---------------------------------------------------------------------------
// OPE8 Float scribes

/** Points a Float Scribe gets when the Division's own Scribes can't take the Shift. */
export const FLOAT_BOOST = 60;

export const ScribeCoverageInput = z.object({
  isFloat: z.boolean().optional(),
  homeZip: HomeZip.nullable().optional(),
});
export type ScribeCoverageInput = z.infer<typeof ScribeCoverageInput>;

// ---------------------------------------------------------------------------
// COM1 Same-day site emergency

export const SiteEmergencyInput = z.object({
  siteId: id,
  /** What happened and what to do, e.g. "Power outage, clinic closed. Go home; you'll be paid per policy." */
  message: patientSafe(z.string().trim().min(3).max(500)),
});
export type SiteEmergencyInput = z.infer<typeof SiteEmergencyInput>;

export const SiteEmergencyRecipient = z.object({
  kind: z.enum(["scribe", "provider"]),
  personId: id,
  name: z.string(),
  readAt: z.string().nullable(),
  /** No email or account to reach them. */
  unreachable: z.boolean(),
});
export type SiteEmergencyRecipient = z.infer<typeof SiteEmergencyRecipient>;

export const SiteEmergencyView = z.object({
  id,
  siteId: id,
  siteName: z.string(),
  date: z.string(),
  message: z.string(),
  closureId: z.string().nullable(),
  cancelled: z.number(),
  createdByName: z.string(),
  createdAt: z.string(),
  recipients: z.array(SiteEmergencyRecipient),
});
export type SiteEmergencyView = z.infer<typeof SiteEmergencyView>;

/** What a Scribe sees on their schedule. */
export const PortalEmergency = z.object({ id, siteName: z.string(), date: z.string(), message: z.string(), readAt: z.string().nullable() });
export type PortalEmergency = z.infer<typeof PortalEmergency>;

export function readCount(rs: SiteEmergencyRecipient[], kind: SiteEmergencyRecipient["kind"]): { read: number; total: number } {
  const mine = rs.filter((r) => r.kind === kind);
  return { read: mine.filter((r) => r.readAt).length, total: mine.length };
}

// ---------------------------------------------------------------------------
// COM6 Reply YES to claim

/** An SMS offer can be answered for this long. */
export const SMS_OFFER_HOURS = 12;
export const SMS_YES_LINE = "Reply YES to take it.";

/** YES, Y, yes!, Sí, si: a Scribe taking the offered Shift. */
export function isYes(body: string): boolean {
  const t = body.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z]/g, "");
  return t === "yes" || t === "y" || t === "si" || t === "yep" || t === "yeah";
}

/** The Shift an Open Shift notification is about, from its dedupe key "open:<shiftId>:<date>". */
export function shiftIdFromOpenKey(key: string | null | undefined): string | null {
  const m = /^open:([^:]+):/.exec(key ?? "");
  return m ? m[1]! : null;
}

/** What the reply text says after a YES. */
export function smsReplyText(outcome: "claimed" | "requested" | "taken" | "not_open" | "blocked" | "no_offer", label: string | null, reason?: string): string {
  const what = label ? ` (${label})` : "";
  switch (outcome) {
    case "claimed":
      return `It's yours${what}. Check your email for the confirmation.`;
    case "requested":
      return `Requested${what}. Your Chief Scribe will confirm.`;
    case "taken":
      return `Sorry, someone already took that shift${what}.`;
    case "not_open":
      return `That shift isn't open any more${what}.`;
    case "blocked":
      return `We couldn't give you that shift${what}${reason ? `: ${reason}` : ""}. Open Roster for details.`;
    case "no_offer":
      return "We couldn't find a recent shift offer for this number. Open Roster to pick up shifts.";
  }
}
