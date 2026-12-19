/**
 * Scribe portal, ideas round three (workstream 8, docs/adr/0049): Shifts for you (SCR1), I want
 * more hours (SCR2), end-of-shift check-out (SCR3), directions to the Site (SCR4) and peer
 * shout-outs (SCR5). Pure code and schemas shared by web, api and the future phone apps.
 */
import { z } from "zod";
import { patientSafe } from "./patient-info";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ---------------------------------------------------------------------------
// SCR1 Shifts for you: a "For you" order for the portal's Pick up list. Eligibility is unchanged;
// this only orders the list and says why, in short reason chips.

export interface ForYouFacts {
  followedProvider: boolean;
  followedSite: boolean;
  /** My worked Shifts with this Provider in the last 180 days. */
  pastWithProvider: number;
  providerName: string;
  /** preferenceFit(): null when I stated no preferences. */
  preferenceFit: number | null;
  /** Miles from my home ZIP; null when unknown or remote. */
  commuteMiles: number | null;
  /** Held for me by the Pickup Waitlist (OPE6). */
  heldForMe: boolean;
  /** It clashes with one of my Shifts (I couldn't take it anyway). */
  conflict: boolean;
}

export const ForYou = z.object({
  score: z.number(),
  /** Short reasons, best first, e.g. "You follow this provider". At most three. */
  reasons: z.array(z.string()),
});
export type ForYou = z.infer<typeof ForYou>;

/** Points behind the For you order; one place so the help text and tests agree. */
export const FOR_YOU_POINTS = {
  heldForMe: 50,
  followed: 30,
  pastPerShift: 3,
  pastMax: 30,
  fitsPreferences: 20,
  nearHome: 10,
  fairlyNear: 5,
  conflict: -60,
} as const;

/** Miles that count as near home / fairly near for the For you order. */
export const FOR_YOU_NEAR_MILES = 10;
export const FOR_YOU_FAIRLY_NEAR_MILES = 25;

export function forYou(f: ForYouFacts, miles: { near: number; fairlyNear: number } = { near: FOR_YOU_NEAR_MILES, fairlyNear: FOR_YOU_FAIRLY_NEAR_MILES }): ForYou {
  const P = FOR_YOU_POINTS;
  const r: [number, string][] = [];
  if (f.heldForMe) r.push([P.heldForMe, "Held for you"]);
  if (f.followedProvider) r.push([P.followed, "You follow this provider"]);
  else if (f.followedSite) r.push([P.followed, "You follow this site"]);
  if (f.pastWithProvider > 0) {
    r.push([Math.min(f.pastWithProvider * P.pastPerShift, P.pastMax), `Worked with ${f.providerName} ${f.pastWithProvider}×`]);
  }
  if (f.preferenceFit != null && f.preferenceFit > 0) {
    r.push(f.preferenceFit >= 1 ? [P.fitsPreferences, "Fits your days and hours"] : [Math.round(P.fitsPreferences * f.preferenceFit / 2), "Partly fits your preferences"]);
  }
  if (f.commuteMiles != null) {
    const mi = Math.round(f.commuteMiles);
    if (f.commuteMiles <= miles.near) r.push([P.nearHome, `${mi} mi from home`]);
    else if (f.commuteMiles <= miles.fairlyNear) r.push([P.fairlyNear, `${mi} mi from home`]);
  }
  if (f.conflict) r.push([P.conflict, "Clashes with your shift"]);
  const score = r.reduce((s, [n]) => s + n, 0);
  // Positive reasons only, best first; the clash already shows as a warning on the card.
  const reasons = r.filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, t]) => t);
  return { score, reasons };
}

/** For you order: best score first, then soonest. */
export function byForYou<T extends { startsAt: string; forYou?: ForYou | null }>(a: T, b: T): number {
  return (b.forYou?.score ?? 0) - (a.forYou?.score ?? 0) || Date.parse(a.startsAt) - Date.parse(b.startsAt);
}

// ---------------------------------------------------------------------------
// SCR2 I want more hours.

export const MoreHoursInput = z
  .object({
    on: z.boolean(),
    /** Optional range; null = from today / no end. */
    from: isoDate.nullable().default(null),
    until: isoDate.nullable().default(null),
    /** Extra hours a week I'd take; null = no limit stated. */
    maxExtraHours: z.number().int().min(1).max(60).nullable().default(null),
  })
  .refine((v) => !v.from || !v.until || v.from <= v.until, { message: "The end date is before the start date", path: ["until"] });
export type MoreHoursInput = z.infer<typeof MoreHoursInput>;

export const MoreHours = z.object({
  from: isoDate.nullable(),
  until: isoDate.nullable(),
  maxExtraHours: z.number().nullable(),
  /** When I turned it on. */
  since: z.string(),
});
export type MoreHours = z.infer<typeof MoreHours>;

/** True when the wish covers this date (YYYY-MM-DD). */
export function wantsMoreHoursOn(m: MoreHours | null | undefined, date: string): boolean {
  if (!m) return false;
  if (m.from && date < m.from) return false;
  if (m.until && date > m.until) return false;
  return true;
}

/** "Wants more hours until Jan 31 (up to 8 h a week)" for managers. */
export function moreHoursLabel(m: MoreHours): string {
  const fmt = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const when = m.from && m.until ? ` ${fmt(m.from)} to ${fmt(m.until)}` : m.until ? ` until ${fmt(m.until)}` : m.from ? ` from ${fmt(m.from)}` : "";
  return `Wants more hours${when}${m.maxExtraHours ? ` (up to ${m.maxExtraHours} h a week extra)` : ""}`;
}

export const MoreHoursScribe = z.object({
  scribeId: id,
  name: z.string(),
  moreHours: MoreHours,
  /** Hours scheduled this week (Sunday to Saturday, org time). */
  weekHours: z.number(),
});
export type MoreHoursScribe = z.infer<typeof MoreHoursScribe>;

// ---------------------------------------------------------------------------
// SCR3 End-of-shift check-out.

export const CHECK_OUT_ISSUES = ["provider_late", "ehr_down", "left_early", "other"] as const;
export const CheckOutIssue = z.enum(CHECK_OUT_ISSUES);
export type CheckOutIssue = z.infer<typeof CheckOutIssue>;
export const CHECK_OUT_ISSUE_LABEL: Record<CheckOutIssue, string> = {
  provider_late: "Provider was late",
  ehr_down: "EHR was down",
  left_early: "Left early",
  other: "Something else",
};

export const CheckOutInput = z
  .object({
    /** Empty = all good. */
    issues: z.array(CheckOutIssue).max(CHECK_OUT_ISSUES.length).default([]),
    /** Short note for the chief. Never patient information (docs/adr/0004). */
    note: patientSafe(z.string().trim().max(300)).nullable().default(null),
  })
  .refine((v) => !v.issues.includes("other") || !!v.note, { message: "Say what happened", path: ["note"] });
export type CheckOutInput = z.infer<typeof CheckOutInput>;

/** A Shift of mine that just ended and still waits for a check-out. */
export const PendingCheckOut = z.object({
  shiftId: id,
  providerName: z.string(),
  siteName: z.string(),
  siteTimezone: z.string(),
  startsAt: z.string(),
  endsAt: z.string(),
});
export type PendingCheckOut = z.infer<typeof PendingCheckOut>;

/** Check-out issues for managers (reports, the chief's day). */
export const CheckOutIssueRow = z.object({
  id,
  shiftId: id,
  scribeId: id,
  scribeName: z.string(),
  providerName: z.string(),
  siteName: z.string(),
  startsAt: z.string(),
  siteTimezone: z.string(),
  issues: z.array(CheckOutIssue),
  note: z.string().nullable(),
  createdAt: z.string(),
});
export type CheckOutIssueRow = z.infer<typeof CheckOutIssueRow>;

export const CheckOutReport = z.object({
  from: isoDate,
  to: isoDate,
  /** Check-outs sent, and how many had an issue. */
  total: z.number(),
  withIssues: z.number(),
  counts: z.record(CheckOutIssue, z.number()),
  rows: z.array(CheckOutIssueRow),
});
export type CheckOutReport = z.infer<typeof CheckOutReport>;

/** Count each issue across check-outs. */
export function countIssues(rows: { issues: readonly string[] }[]): Record<CheckOutIssue, number> {
  const out = Object.fromEntries(CHECK_OUT_ISSUES.map((k) => [k, 0])) as Record<CheckOutIssue, number>;
  for (const r of rows) for (const i of r.issues) if (i in out) out[i as CheckOutIssue] += 1;
  return out;
}

/** How long after a Shift ends the portal still asks for a check-out. */
export const CHECK_OUT_WINDOW_HOURS = 24;

// ---------------------------------------------------------------------------
// SCR4 Directions to the Site: a plain https link, no maps API or key.

/** Apple Maps on iPhone and iPad, Google Maps everywhere else (Ale uses Android). */
export function directionsUrl(address: string, userAgent = ""): string {
  const q = encodeURIComponent(address.trim());
  return /iPhone|iPad|iPod|Macintosh/.test(userAgent) && /Mobile|iPad/.test(userAgent)
    ? `https://maps.apple.com/?daddr=${q}`
    : `https://www.google.com/maps/dir/?api=1&destination=${q}`;
}

// ---------------------------------------------------------------------------
// SCR5 Peer shout-outs: a Scribe thanks a colleague they can see (the client wall applies).

export const ShoutOutInput = z.object({
  scribeId: id,
  /** A Shift they covered for me, optional. */
  shiftId: id.nullable().optional(),
  /** Never patient information (docs/adr/0004). */
  message: patientSafe(z.string().trim().min(2).max(280)),
});
export type ShoutOutInput = z.infer<typeof ShoutOutInput>;

/** A Shift a colleague covered for me (they took it from my time off or my post), to tie a shout-out to. */
export const CoveredShift = z.object({ shiftId: id, label: z.string() });
export type CoveredShift = z.infer<typeof CoveredShift>;

/** A thank-you on a Scribe's profile, from a manager (kudos) or a colleague (shout-out). */
export const ShoutOutView = z.object({
  id,
  fromName: z.string(),
  /** True when a colleague sent it, false for a manager's kudos. */
  peer: z.boolean(),
  message: z.string(),
  shiftLabel: z.string().nullable(),
  createdAt: z.string(),
  /** Managers only: hidden by a manager. */
  hidden: z.boolean().optional(),
});
export type ShoutOutView = z.infer<typeof ShoutOutView>;
