/**
 * Admin and reliability (round two, workstream 8, docs/adr/0032): data health check (LIV2),
 * manager handover (ADM1), quarterly access review (ADM2), settings history (ADM4), job
 * heartbeat (OPS1) and the free-plan limits watch (OPS2). Shared by the API and the web app.
 */
import { z } from "zod";

// ---- Data health check (LIV2) -------------------------------------------

export const DATA_HEALTH_CHECKS = [
  "provider_no_division",
  "provider_no_email",
  "pattern_no_scribe",
  "scribe_no_phone",
  "scribe_no_personal_email",
  "site_no_address",
  "site_no_map_pin",
] as const;
export type DataHealthCheck = (typeof DATA_HEALTH_CHECKS)[number];

export const DATA_HEALTH_LABELS: Record<DataHealthCheck, { title: string; why: string }> = {
  provider_no_division: { title: "Providers without a division", why: "Only senior roles see them, and no Chief Scribe gets their requests." },
  provider_no_email: { title: "Providers without an email", why: "They miss notices when their scribe changes or a shift goes unfilled." },
  pattern_no_scribe: { title: "Regular schedules without a regular scribe", why: "Every shift they make starts open." },
  scribe_no_phone: { title: "Active scribes without a phone", why: "Managers can't call or text them about same-day changes." },
  scribe_no_personal_email: { title: "Active scribes without a personal email", why: "Reminders, booking links and invites go to the personal email." },
  site_no_address: { title: "Sites without an address", why: "Scribes see no address on their prep card." },
  site_no_map_pin: { title: "Sites without a map pin", why: "Clock-in location checks can't work there." },
};

export interface DataHealthItem {
  id: string;
  name: string;
  /** Second line, e.g. the provider of a regular schedule. */
  detail: string | null;
  /** Where to fix it in the admin app. */
  href: string;
}

export interface DataHealthGroup {
  check: DataHealthCheck;
  title: string;
  why: string;
  count: number;
  /** The first 50; count says how many in all. */
  items: DataHealthItem[];
}

export interface DataHealthReport {
  checkedAt: string;
  total: number;
  groups: DataHealthGroup[];
}

// ---- Job heartbeat (OPS1) -------------------------------------------------

/** How often a Cron Trigger runs, in minutes, from its schedule. Unknown schedules are treated as daily. */
export function cronEveryMinutes(cron: string): number {
  const step = cron.match(/^\*\/(\d+) \* \* \* \*$/);
  if (step) return Number(step[1]);
  if (cron === "* * * * *") return 1;
  if (/^\d+ \* \* \* \*$/.test(cron)) return 60;
  return 24 * 60;
}

/** A run is missed when nothing finished for two periods plus 10 minutes of slack. */
export function jobOverdue(lastFinishedAt: string | null, everyMinutes: number, now: Date): boolean {
  if (!lastFinishedAt) return false;
  return now.getTime() - Date.parse(lastFinishedAt) > (2 * everyMinutes + 10) * 60_000;
}

export interface JobRunView {
  job: string;
  /** Plain-English name, e.g. "Shift generator". */
  label: string;
  cron: string;
  everyMinutes: number;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastOk: boolean;
  lastError: string | null;
  lastDurationMs: number | null;
  runs: number;
  failures: number;
  overdue: boolean;
  /** Companies the last run worked on, and how many there are (docs/adr/0069); null for whole-app jobs. */
  lastOrgCount: number | null;
  orgsTotal: number | null;
}

// ---- Free-plan limits watch (OPS2) ----------------------------------------

export const USAGE_METRICS = ["d1_rows_read", "d1_rows_written", "worker_requests", "gmail_sends"] as const;
export type UsageMetric = (typeof USAGE_METRICS)[number];

/**
 * Daily caps. Cloudflare Workers Free (checked 2026-12-17 on developers.cloudflare.com/d1/platform/pricing):
 * D1 5 million rows read and 100,000 rows written a day, Workers 100,000 requests a day, all reset
 * at 00:00 UTC; D1 queries fail past the cap. Gmail (Google Workspace) sends 2,000 messages a day
 * per user. Change here if the plans change.
 */
export const USAGE_LIMITS: Record<UsageMetric, { label: string; limit: number; source: "cloudflare" | "roster" }> = {
  d1_rows_read: { label: "Database rows read", limit: 5_000_000, source: "cloudflare" },
  d1_rows_written: { label: "Database rows written", limit: 100_000, source: "cloudflare" },
  worker_requests: { label: "Worker requests", limit: 100_000, source: "cloudflare" },
  gmail_sends: { label: "Gmail emails sent", limit: 2_000, source: "roster" },
};

/** Warn senior roles once a day per metric at this share of the cap. */
export const USAGE_WARN_AT = 0.8;

export interface UsageMetricView {
  metric: UsageMetric;
  label: string;
  limit: number;
  /** Null when not measured (Cloudflare not connected). */
  value: number | null;
  share: number | null;
  warn: boolean;
  updatedAt: string | null;
}

export interface UsageView {
  /** UTC day the counts are for (the caps reset at 00:00 UTC). */
  day: string;
  /** CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are set, so Cloudflare usage is read hourly. */
  cloudflareConnected: boolean;
  lastCloudflareError: string | null;
  metrics: UsageMetricView[];
}

// ---- Settings history (ADM4) ----------------------------------------------

export interface SettingsFieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface SettingsChangeView {
  id: string;
  area: string;
  /** e.g. "Coverage", "Feature: Attendance", "Division settings: North". */
  areaLabel: string;
  changedBy: string | null;
  changedAt: string;
  /** What changed, field by field. A whole row added or removed shows as one change of "(default)". */
  fields: SettingsFieldChange[];
  revertOf: string | null;
  revertedAt: string | null;
  revertedBy: string | null;
  /** Can be reverted now: not reverted yet and nothing changed it since. */
  canRevert: boolean;
}

// ---- Quarterly access review (ADM2) ---------------------------------------

/** "2027-Q1" for a date. Quarters start Jan, Apr, Jul, Oct. */
export function quarterOf(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  return `${date.getUTCFullYear()}-Q${Math.floor(date.getUTCMonth() / 3) + 1}`;
}

export const ACCESS_DECISIONS = ["keep", "remove"] as const;
export type AccessDecision = (typeof ACCESS_DECISIONS)[number];

export const AccessDecisionInput = z.object({
  userId: z.string().min(1),
  decision: z.enum(ACCESS_DECISIONS),
});
export type AccessDecisionInput = z.infer<typeof AccessDecisionInput>;

export interface AccessReviewPerson {
  userId: string;
  name: string;
  email: string;
  role: string;
  roleLabel: string;
  divisions: string[];
  /** Last time Roster saw them signed in; null = never signed in. */
  lastSeenAt: string | null;
  decision: AccessDecision | null;
  decidedBy: string | null;
  decidedAt: string | null;
}

export interface AccessReviewView {
  quarter: string;
  /** Null until the first decision this quarter. */
  startedAt: string | null;
  completedAt: string | null;
  completedBy: string | null;
  people: AccessReviewPerson[];
  /** Earlier quarters, newest first. */
  history: { quarter: string; completedAt: string | null; completedBy: string | null; kept: number; removed: number }[];
}

// ---- Manager handover (ADM1) ------------------------------------------------

export const HANDOVER_PARTS = ["divisions", "tasks", "rules", "delegations"] as const;
export type HandoverPart = (typeof HANDOVER_PARTS)[number];

export const HANDOVER_PART_LABELS: Record<HandoverPart, string> = {
  divisions: "Divisions (and the pending requests routed through them)",
  tasks: "Open tasks they own",
  rules: "Automation rules that notify them",
  delegations: "Cover-when-away dates where they cover someone",
};

export const HandoverInput = z
  .object({
    fromUserId: z.string().min(1),
    toUserId: z.string().min(1),
    parts: z.array(z.enum(HANDOVER_PARTS)).min(1),
    /** Divisions to move; empty or missing = all of theirs. */
    divisionIds: z.array(z.string().min(1)).optional(),
  })
  .refine((v) => v.fromUserId !== v.toUserId, { message: "Pick two different managers.", path: ["toUserId"] });
export type HandoverInput = z.infer<typeof HandoverInput>;

export interface HandoverPreview {
  from: { userId: string; name: string; roleLabel: string };
  to: { userId: string; name: string; roleLabel: string };
  divisions: { id: string; name: string }[];
  /** Pending requests in those Divisions: they follow the Divisions, so they move too. */
  pending: { timeOff: number; pickups: number; corrections: number };
  tasks: number;
  rules: number;
  delegations: number;
  /** Senior roles see every Division, so moving Divisions to them changes nothing. */
  toSeesAll: boolean;
}

export interface HandoverResult {
  id: string;
  moved: { divisions: number; tasks: number; rules: number; delegations: number };
}

export interface HandoverView {
  id: string;
  fromName: string;
  toName: string;
  byName: string | null;
  at: string;
  moved: HandoverResult["moved"];
}
