/**
 * Providers, clients and reports (round two, workstream 6, docs/adr/0030).
 *
 * - Clients (PRO3): a light grouping, a name plus a set of Sites, used for the quarterly
 *   business review pack and coverage commitments. Not a full account (Ale, 2026-12-17).
 * - Coverage commitments (PRO4), the new site checklist (PRO6), scribe intros (PRO8).
 * - Report builder (MET3), live Google Sheet reports (MET2), utilisation (MET4), chief
 *   workload (MET5), publish lead time (MET6) and year over year (MET7).
 *
 * Everything here is computed from Roster's own data; no AI writes numbers (docs/adr/0020).
 */
import { z } from "zod";
// quarterOf ("2026-Q4" for a date) is shared with the access review (admin-health.ts).
import { quarterOf } from "./admin-health";
import type { ExportCell } from "./export";
import { dateFormat } from "./intl";

const id = z.string().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");
const ref = z.object({ id: z.string(), name: z.string() });
export type Ref = z.infer<typeof ref>;

const DAY = 86_400_000;
const addDay = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// Dates: quarters and "the same dates last year".

export const quarterKey = z.string().regex(/^\d{4}-Q[1-4]$/, "YYYY-Qn");


/** First and last day of a quarter like "2026-Q4". */
export function quarterRange(q: string): { from: string; to: string } {
  const y = Number(q.slice(0, 4));
  const n = Number(q.slice(6));
  const firstMonth = (n - 1) * 3 + 1;
  const from = `${y}-${String(firstMonth).padStart(2, "0")}-01`;
  const to = new Date(Date.UTC(y, firstMonth + 2, 0)).toISOString().slice(0, 10);
  return { from, to };
}

export function previousQuarter(q: string): string {
  const y = Number(q.slice(0, 4));
  const n = Number(q.slice(6));
  return n === 1 ? `${y - 1}-Q4` : `${y}-Q${n - 1}`;
}

export function quarterLabel(q: string): string {
  return `Q${q.slice(6)} ${q.slice(0, 4)}`;
}

/** The same calendar date a year earlier (Feb 29 becomes Feb 28), for year-over-year (MET7). */
export function yearAgo(date: string): string {
  const y = Number(date.slice(0, 4)) - 1;
  const md = date.slice(5);
  if (md === "02-29") return `${y}-02-28`;
  return `${y}-${md}`;
}

export function yearAgoRange(r: { from: string; to: string }): { from: string; to: string } {
  return { from: yearAgo(r.from), to: yearAgo(r.to) };
}

/** Change from last year as a whole percent, or null when there's nothing to compare. */
export function percentChange(now: number | null, before: number | null): number | null {
  if (now === null || before === null || before === 0) return null;
  return Math.round(((now - before) / Math.abs(before)) * 100);
}

// ---------------------------------------------------------------------------
// Clients (PRO3).

export const ClientInput = z.object({
  name: z.string().trim().min(1, "Give the client a name.").max(120),
  /** A Site belongs to at most one client; saving moves it here. */
  siteIds: z.array(id).max(200),
});
export type ClientInput = z.infer<typeof ClientInput>;

export const ClientView = z.object({
  id,
  name: z.string(),
  sites: z.array(ref),
  /** "Our own" (docs/adr/0067): left out of client-facing reports such as the business review. */
  internal: z.boolean().optional(),
});
export type ClientView = z.infer<typeof ClientView>;

// ---------------------------------------------------------------------------
// Quarterly business review pack (PRO3).

export const ReviewTotals = z.object({
  shifts: z.number().int(),
  covered: z.number().int(),
  /** Coverage: share of shifts that had a scribe, 0..1. */
  coverage: z.number().nullable(),
  /** Fill rate: share of Open Shifts that were filled, 0..1. */
  fillRate: z.number().nullable(),
  openShifts: z.number().int(),
  filledOpenShifts: z.number().int(),
  medianTimeToFillHours: z.number().nullable(),
  hours: z.number(),
  callOuts: z.number().int(),
});
export type ReviewTotals = z.infer<typeof ReviewTotals>;

export const BusinessReview = z.object({
  client: ref,
  quarter: quarterKey,
  range: z.object({ from: isoDate, to: isoDate }),
  generatedOn: isoDate,
  sites: z.array(ref),
  totals: ReviewTotals,
  previous: ReviewTotals,
  months: z.array(z.object({ month: z.string(), shifts: z.number().int(), covered: z.number().int(), coverage: z.number().nullable() })),
  bySite: z.array(ref.extend({ shifts: z.number().int(), covered: z.number().int(), coverage: z.number().nullable(), hours: z.number() })),
  byProvider: z.array(ref.extend({ shifts: z.number().int(), covered: z.number().int(), coverage: z.number().nullable() })),
  pulse: z.object({ average: z.number().nullable(), responses: z.number().int(), asked: z.number().int() }),
  scribes: z.object({ worked: z.number().int(), newScribes: z.array(ref.extend({ firstShift: isoDate, site: z.string() })) }),
  commitments: z.array(z.object({ label: z.string(), targetPct: z.number().int(), actualPct: z.number().nullable() })),
  /** Open client concerns today (SAM3, docs/adr/0045), oldest first. */
  concerns: z.array(z.object({ title: z.string(), raisedOn: isoDate, status: z.string(), provider: z.string().nullable() })),
});
export type BusinessReview = z.infer<typeof BusinessReview>;

// ---------------------------------------------------------------------------
// Coverage commitments (PRO4).

export const COMMITMENT_KINDS = ["provider", "site", "client"] as const;
export const CommitmentKind = z.enum(COMMITMENT_KINDS);
export type CommitmentKind = z.infer<typeof CommitmentKind>;
export const COMMITMENT_KIND_LABELS: Record<CommitmentKind, string> = { provider: "Provider", site: "Site", client: "Client" };

export const CommitmentInput = z.object({
  kind: CommitmentKind,
  targetId: id,
  targetPct: z.number().int().min(1).max(100),
});
export type CommitmentInput = z.infer<typeof CommitmentInput>;

/** too_few: below target but under 4 shifts in the month, too few to judge (no alert). */
export const COMMITMENT_STATES = ["on_track", "at_risk", "too_few", "no_shifts"] as const;
export type CommitmentState = (typeof COMMITMENT_STATES)[number];

export const CommitmentStatus = z.object({
  id,
  kind: CommitmentKind,
  targetId: id,
  name: z.string(),
  targetPct: z.number().int(),
  month: z.string(),
  shifts: z.number().int(),
  covered: z.number().int(),
  /** Shifts already worked this month that had a scribe, 0..1. */
  soFar: z.number().nullable(),
  /** The whole month as scheduled right now, 0..1. */
  projected: z.number().nullable(),
  state: z.enum(COMMITMENT_STATES),
  /** Shifts that still need a scribe to reach the target. */
  shortBy: z.number().int(),
});
export type CommitmentStatus = z.infer<typeof CommitmentStatus>;

/** Below target as scheduled now = at risk. Fewer than 4 shifts in the month is too few to judge. */
export function commitmentState(targetPct: number, shifts: number, covered: number): { state: CommitmentState; shortBy: number } {
  if (shifts === 0) return { state: "no_shifts", shortBy: 0 };
  const needed = Math.ceil((targetPct / 100) * shifts - 1e-9);
  const shortBy = Math.max(0, needed - covered);
  return { state: shortBy === 0 ? "on_track" : shifts >= 4 ? "at_risk" : "too_few", shortBy };
}

// ---------------------------------------------------------------------------
// New site checklist (PRO6).

export const SITE_CHECKLIST = [
  { key: "badges", label: "Badges arranged for scribes" },
  { key: "parking", label: "Parking details", auto: "Filled from the site's parking info" },
  { key: "ehr_access", label: "Electronic health record (EHR) access set up" },
  { key: "clinic_contact", label: "Clinic contact on file", auto: "Filled when the site has a clinic contact" },
] as const;
export type SiteChecklistKey = (typeof SITE_CHECKLIST)[number]["key"];
export const SiteChecklistKey = z.enum(SITE_CHECKLIST.map((i) => i.key) as [SiteChecklistKey, ...SiteChecklistKey[]]);

export const SiteChecklistInput = z.object({ key: SiteChecklistKey, done: z.boolean() });
export type SiteChecklistInput = z.infer<typeof SiteChecklistInput>;

export const SiteChecklistView = z.object({
  siteId: id,
  name: z.string(),
  items: z.array(z.object({ key: SiteChecklistKey, label: z.string(), done: z.boolean(), doneOn: isoDate.nullable(), auto: z.boolean() })),
  done: z.number().int(),
  total: z.number().int(),
  /** First Shift ever booked at the Site (date), null when none yet. */
  firstShift: isoDate.nullable(),
  /** True until the first Shift has happened. */
  isNew: z.boolean(),
});
export type SiteChecklistView = z.infer<typeof SiteChecklistView>;

/** Which items count as done: ticked by hand, or filled automatically from the Site's own info. */
export function siteChecklistItems(
  ticked: Record<string, string>,
  facts: { parking: boolean; clinicContact: boolean },
): SiteChecklistView["items"] {
  return SITE_CHECKLIST.map((i) => {
    const auto = (i.key === "parking" && facts.parking) || (i.key === "clinic_contact" && facts.clinicContact);
    const doneOn = ticked[i.key] ?? null;
    return { key: i.key, label: i.label, done: auto || !!doneOn, doneOn, auto };
  });
}

// ---------------------------------------------------------------------------
// Scribe intro to a provider (PRO8).

/** Intros go out this many days before the new regular scribe's first shift with the provider. */
export const INTRO_DAYS_AHEAD = 7;

/** sent / needs_manual (Google not connected: open it in Gmail) / failed; due = goes out tonight; scheduled = later; no_email = add the provider's email. */
export const INTRO_STATES = ["sent", "needs_manual", "failed", "due", "scheduled", "no_email"] as const;
export type IntroState = (typeof INTRO_STATES)[number];

export const ScribeIntroView = z.object({
  scribe: ref,
  provider: ref,
  firstShift: isoDate,
  site: z.string(),
  state: z.enum(INTRO_STATES),
  sentAt: z.string().nullable(),
});
export type ScribeIntroView = z.infer<typeof ScribeIntroView>;

export function introEmail(p: { providerName: string; scribeName: string; firstShift: string; siteName: string; weekdays: string; orgName: string }): { subject: string; body: string } {
  const first = p.scribeName.split(/\s+/)[0] || p.scribeName;
  const dr = p.providerName;
  const when = dateFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${p.firstShift}T00:00:00Z`));
  return {
    subject: `Meet ${first}, your new scribe`,
    body:
      `Hi ${dr},\n\n` +
      `${p.scribeName} will be your regular scribe${p.weekdays ? ` on ${p.weekdays}` : ""} at ${p.siteName}, starting ${when}.\n\n` +
      `If there's anything ${first} should know about how you like your notes, reply to this email and we'll pass it on.\n\n` +
      `Thank you,\n${p.orgName}`,
  };
}

// ---------------------------------------------------------------------------
// Report builder (MET3) and live Google Sheet reports (MET2).

export const REPORT_DATASETS = ["shifts", "call_outs"] as const;
export const ReportDataset = z.enum(REPORT_DATASETS);
export type ReportDataset = z.infer<typeof ReportDataset>;
export const REPORT_DATASET_LABELS: Record<ReportDataset, string> = { shifts: "Shifts", call_outs: "Call-outs" };

export const REPORT_GROUPS = ["none", "division", "client", "site", "provider", "scribe", "weekday", "week", "month", "status"] as const;
export const ReportGroup = z.enum(REPORT_GROUPS);
export type ReportGroup = z.infer<typeof ReportGroup>;
export const REPORT_GROUP_LABELS: Record<ReportGroup, string> = {
  none: "No grouping (one total)",
  division: "Division",
  client: "Client",
  site: "Site",
  provider: "Provider",
  scribe: "Scribe",
  weekday: "Day of the week",
  week: "Week",
  month: "Month",
  status: "Covered or open",
};

export const REPORT_MEASURES = ["shifts", "covered", "open", "coverage", "hours", "scribes", "call_outs"] as const;
export const ReportMeasure = z.enum(REPORT_MEASURES);
export type ReportMeasure = z.infer<typeof ReportMeasure>;
export const REPORT_MEASURE_LABELS: Record<ReportMeasure, string> = {
  shifts: "Shifts",
  covered: "Covered",
  open: "Open",
  coverage: "Coverage %",
  hours: "Scribe hours",
  scribes: "Scribes",
  call_outs: "Call-outs",
};

/** What each dataset can be grouped by and measure. */
export const DATASET_OPTIONS: Record<ReportDataset, { groups: readonly ReportGroup[]; measures: readonly ReportMeasure[] }> = {
  shifts: { groups: REPORT_GROUPS, measures: ["shifts", "covered", "open", "coverage", "hours", "scribes"] },
  call_outs: { groups: ["none", "division", "client", "site", "provider", "scribe", "weekday", "week", "month"], measures: ["call_outs", "scribes"] },
};

export const RANGE_PRESETS = ["last_7", "last_30", "last_90", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "next_14", "next_30", "custom"] as const;
export const RangePreset = z.enum(RANGE_PRESETS);
export type RangePreset = z.infer<typeof RangePreset>;
export const RANGE_PRESET_LABELS: Record<RangePreset, string> = {
  last_7: "Last 7 days",
  last_30: "Last 30 days",
  last_90: "Last 90 days",
  this_month: "This month",
  last_month: "Last month",
  this_quarter: "This quarter",
  last_quarter: "Last quarter",
  this_year: "This year",
  next_14: "Next 14 days",
  next_30: "Next 30 days",
  custom: "Choose dates",
};

/** A rolling range, so a saved report (and its live Sheet) always shows current dates. */
export function resolveRange(preset: RangePreset, today: string, custom?: { from?: string | null; to?: string | null }): { from: string; to: string } {
  const monthStart = `${today.slice(0, 7)}-01`;
  switch (preset) {
    case "last_7":
      return { from: addDay(today, -6), to: today };
    case "last_30":
      return { from: addDay(today, -29), to: today };
    case "last_90":
      return { from: addDay(today, -89), to: today };
    case "this_month":
      return { from: monthStart, to: addDay(`${addDay(monthStart, 32).slice(0, 7)}-01`, -1) };
    case "last_month": {
      const prevEnd = addDay(monthStart, -1);
      return { from: `${prevEnd.slice(0, 7)}-01`, to: prevEnd };
    }
    case "this_quarter":
      return quarterRange(quarterOf(today));
    case "last_quarter":
      return quarterRange(previousQuarter(quarterOf(today)));
    case "this_year":
      return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
    case "next_14":
      return { from: today, to: addDay(today, 13) };
    case "next_30":
      return { from: today, to: addDay(today, 29) };
    case "custom": {
      const from = custom?.from ?? addDay(today, -29);
      const to = custom?.to ?? today;
      return from <= to ? { from, to } : { from: to, to: from };
    }
  }
}

export const ReportSpec = z
  .object({
    dataset: ReportDataset,
    groupBy: ReportGroup,
    measures: z.array(ReportMeasure).min(1, "Choose at least one number to show.").max(REPORT_MEASURES.length),
    range: z.object({ preset: RangePreset, from: isoDate.nullable().default(null), to: isoDate.nullable().default(null) }),
    filters: z
      .object({
        divisionIds: z.array(id).max(50).default([]),
        clientIds: z.array(id).max(50).default([]),
        siteIds: z.array(id).max(200).default([]),
        providerIds: z.array(id).max(500).default([]),
        /** Shifts only: just covered or just open ones. */
        status: z.enum(["covered", "open"]).nullable().default(null),
      })
      .default({ divisionIds: [], clientIds: [], siteIds: [], providerIds: [], status: null }),
    /** Year over year (MET7): adds last year's number and the change for each measure. */
    compareYearAgo: z.boolean().default(false),
  })
  .superRefine((s, ctx) => {
    const opts = DATASET_OPTIONS[s.dataset];
    if (!opts.groups.includes(s.groupBy)) ctx.addIssue({ code: "custom", path: ["groupBy"], message: `${REPORT_DATASET_LABELS[s.dataset]} can't be grouped by ${REPORT_GROUP_LABELS[s.groupBy].toLowerCase()}.` });
    for (const m of s.measures) {
      if (!opts.measures.includes(m)) ctx.addIssue({ code: "custom", path: ["measures"], message: `${REPORT_MEASURE_LABELS[m]} isn't available for ${REPORT_DATASET_LABELS[s.dataset].toLowerCase()}.` });
    }
    if (s.range.preset === "custom" && s.range.from && s.range.to && Date.parse(s.range.to) - Date.parse(s.range.from) > 732 * DAY) {
      ctx.addIssue({ code: "custom", path: ["range"], message: "Pick two years or less." });
    }
  });
export type ReportSpec = z.infer<typeof ReportSpec>;

export const DEFAULT_REPORT_SPEC: ReportSpec = {
  dataset: "shifts",
  groupBy: "site",
  measures: ["shifts", "covered", "coverage", "hours"],
  range: { preset: "last_30", from: null, to: null },
  filters: { divisionIds: [], clientIds: [], siteIds: [], providerIds: [], status: null },
  compareYearAgo: false,
};

export const SavedReportInput = z.object({ name: z.string().trim().min(1, "Name the report.").max(80), spec: ReportSpec });
export type SavedReportInput = z.infer<typeof SavedReportInput>;

export const LiveSheetView = z.object({ id, url: z.string(), lastRefreshedAt: z.string().nullable(), lastError: z.string().nullable() });
export type LiveSheetView = z.infer<typeof LiveSheetView>;

export const SavedReportView = z.object({
  id,
  name: z.string(),
  spec: ReportSpec,
  /** Name of the manager who saved it, and their user id (they or a senior role may change it). */
  createdBy: z.string().nullable(),
  createdById: z.string().nullable(),
  updatedAt: z.string(),
  liveSheet: LiveSheetView.nullable(),
});
export type SavedReportView = z.infer<typeof SavedReportView>;

export interface ReportResult {
  title: string;
  range: { from: string; to: string };
  yearAgo: { from: string; to: string } | null;
  columns: string[];
  rows: ExportCell[][];
}

// ---------------------------------------------------------------------------
// Team metrics: utilisation (MET4), chief workload (MET5), publish lead time (MET6).

export const UTILISATION_BANDS = ["room", "ok", "over", "unknown"] as const;
export type UtilisationBand = (typeof UTILISATION_BANDS)[number];
export const UTILISATION_BAND_LABELS: Record<UtilisationBand, string> = {
  room: "Wants more work",
  ok: "About right",
  over: "Over their hours",
  unknown: "No hours stated",
};

/** Under 75% of the hours they asked for = room for more; over 105% = over. */
export function utilisationBand(scheduledPerWeek: number, preferred: number | null): UtilisationBand {
  if (!preferred) return "unknown";
  const r = scheduledPerWeek / preferred;
  return r < 0.75 ? "room" : r > 1.05 ? "over" : "ok";
}

export interface UtilisationRow {
  scribe: Ref;
  preferredHours: number | null;
  scheduledHoursPerWeek: number;
  ratio: number | null;
  band: UtilisationBand;
}

export interface WorkloadRow {
  user: Ref;
  role: string;
  divisions: string[];
  approvals: number;
  tasks: number;
  scheduling: number;
  total: number;
  /** Open Shifts in the next 14 days in their Divisions (all Divisions for senior roles). */
  openGaps: number;
}

/** Activity Log action keys that count as an approval or denial (MET5). */
export function isApprovalAction(action: string): boolean {
  return /(\.|_)(approve|deny|reject)$/.test(action) || action === "coverage.draft_decide";
}

export interface LeadTimeRow {
  division: Ref;
  shifts: number;
  medianDays: number | null;
  /** Shifts published less than 14 days before they started. */
  shortNotice: number;
  shortShare: number | null;
  callOuts: number;
  /** Call-outs per 100 covered shifts. */
  callOutRate: number | null;
}

export const SHORT_NOTICE_DAYS = 14;
