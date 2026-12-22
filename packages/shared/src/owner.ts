/**
 * Owner console for Roster staff (multi-company M5, docs/adr/0071): companies, sign-ups, health, and support access. Shared by the API and the web app.
 */
import { z } from "zod";
import type { CompanyNumber, CompanyNumbersInput, CompanyStatus } from "./company";
import type { JobRunView, UsageMetricView } from "./admin-health";
import { patientSafe } from "./patient-info";

// ---- Staff ------------------------------------------------------------------

export interface OwnerMe {
  email: string;
  name: string;
}

// ---- Setup progress (recorded by first-run setup, M4) -------------------------

export interface SetupProgress {
  done: number;
  total: number;
  /** Label of the next step, or null when finished. */
  next: string | null;
  finishedAt: string | null;
}

// ---- Companies --------------------------------------------------------------

/** Days an active worker is counted over. */
export const ACTIVE_WORKER_DAYS = 30;

export interface OwnerCompanyRow {
  id: string;
  name: string;
  slug: string | null;
  /** The company's own address, or null while every company shares one. */
  url: string | null;
  status: CompanyStatus;
  createdAt: string;
  managers: number;
  /** People with a published shift that started in the last ACTIVE_WORKER_DAYS days: the count a price would use. */
  activeWorkers: number;
  /** The last time anyone signed in used Roster, or null. */
  lastActiveAt: string | null;
  /** Null: this company was made before first-run setup existed. */
  setup: SetupProgress | null;
  /** Support access is on now, until this time. */
  supportUntil: string | null;
}

export interface OwnerErrorView {
  id: string;
  where: string;
  message: string;
  count: number;
  firstAt: string;
  lastAt: string;
  company: { id: string; name: string } | null;
}

export interface OwnerLogEntry {
  id: string;
  at: string;
  who: string;
  summary: string;
  company: { id: string; name: string } | null;
}

export interface OwnerCompanyDetail extends OwnerCompanyRow {
  timezone: string;
  signInDomains: string[];
  /** Who can change the company's settings: the people to contact. */
  contacts: { name: string; email: string; role: string }[];
  counts: { workers: number; providers: number; sites: number; shiftsLast30: number };
  /** The numbers it uses now; `own` holds the ones staff assigned (null = the shared one). */
  numbers: { sms: CompanyNumber; whatsapp: CompanyNumber; own: CompanyNumbersInput };
  /** Emails sent today against Gmail's daily limit. */
  emails: UsageMetricView | null;
  /** The last time a scheduled job worked on this company. */
  lastJobAt: string | null;
  errors: OwnerErrorView[];
  /** Who started the company, when known. */
  startedBy: { name: string; email: string } | null;
  support: { id: string; grantedBy: string; reason: string | null; endsAt: string } | null;
  log: OwnerLogEntry[];
}

export const CompanyStatusInput = z.object({
  status: z.enum(["active", "suspended", "closed"]),
  /** Closing asks for the company's name, typed. */
  confirmName: z.string().max(200).optional(),
});

/** A company someone started themselves, for the Sign-ups page. */
export interface OwnerSignUp extends OwnerCompanyRow {
  startedBy: { name: string; email: string };
}

export interface OwnerHealth {
  jobs: JobRunView[];
  usage: { day: string; cloudflareConnected: boolean; lastCloudflareError: string | null; metrics: UsageMetricView[] };
  errors: OwnerErrorView[];
}

// ---- Support access ---------------------------------------------------------

/** How long a company can let support in for. */
export const SUPPORT_HOURS = [1, 4, 24, 72] as const;
export const SUPPORT_HOURS_LABEL: Record<(typeof SUPPORT_HOURS)[number], string> = { 1: "1 hour", 4: "4 hours", 24: "1 day", 72: "3 days" };

export const SupportGrantInput = z.object({
  hours: z.union([z.literal(1), z.literal(4), z.literal(24), z.literal(72)]),
  reason: patientSafe(z.string().trim().max(300)).nullish(),
});
export type SupportGrantInput = z.infer<typeof SupportGrantInput>;

export interface SupportGrantView {
  id: string;
  grantedBy: string;
  reason: string | null;
  createdAt: string;
  endsAt: string;
  endedAt: string | null;
  endedBy: string | null;
  active: boolean;
  /** What support opened, newest first. */
  views: SupportViewEntry[];
}

export interface SupportViewEntry {
  id: string;
  who: string;
  /** Plain name of the part of Roster, e.g. "Shifts". */
  area: string;
  path: string;
  views: number;
  lastAt: string;
}

/** In /api/me while Roster support is looking at a company. */
export interface SupportSessionInfo {
  staffName: string;
  endsAt: string;
}
