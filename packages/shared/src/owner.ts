/**
 * Owner console for Roster staff (multi-company M5, docs/adr/0071): companies, sign-ups, invite
 * codes, health, and support access. Shared by the API and the web app.
 */
import { z } from "zod";
import type { CompanyStatus } from "./company";
import type { JobRunView, UsageMetricView } from "./admin-health";
import { patientSafe } from "./patient-info";

// ---- Staff ------------------------------------------------------------------

export interface OwnerMe {
  email: string;
  name: string;
}

// ---- Invite codes -----------------------------------------------------------

/** Letters and digits that can't be mistaken for each other (no 0/O, 1/I/L, U/V). */
export const INVITE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
export const INVITE_LENGTH = 12;

/** What a person typed or pasted, as stored: upper case, no spaces or dashes. */
export const normalizeInviteCode = (code: string): string => code.slice(0, 100).toUpperCase().replace(/[^A-Z0-9]/g, "");

/** "ABCDEFGHJKMN" → "ABCD-EFGH-JKMN". */
export const formatInviteCode = (code: string): string => normalizeInviteCode(code).match(/.{1,4}/g)?.join("-") ?? "";

export type InviteReason = "unknown" | "expired" | "used" | "revoked" | "other_email";

/** What the person signing up reads when a code doesn't work. */
export const INVITE_REASON_TEXT: Record<InviteReason, string> = {
  unknown: "That code doesn't match an invite. Check it and try again.",
  expired: "That invite code has expired. Ask Roster for a new one.",
  used: "That invite code was already used. Ask Roster for a new one.",
  revoked: "That invite code was turned off. Ask Roster for a new one.",
  other_email: "That invite code is for a different email. Sign in with the email it was sent to.",
};

export type InviteStatus = "ready" | "used" | "expired" | "revoked";

export const NewInviteCodeInput = z.object({
  note: patientSafe(z.string().trim().max(120)).nullish(),
  email: z.string().trim().toLowerCase().email().nullish().or(z.literal("").transform(() => null)),
  maxUses: z.number().int().min(1).max(50).default(1),
  /** Days until it expires; null = never. */
  days: z.number().int().min(1).max(365).nullable().default(30),
});
export type NewInviteCodeInput = z.input<typeof NewInviteCodeInput>;

export interface InviteCodeView {
  id: string;
  /** With dashes, ready to read out. */
  code: string;
  /** The sign-up page with the code filled in. */
  link: string;
  note: string | null;
  email: string | null;
  maxUses: number;
  uses: number;
  status: InviteStatus;
  expiresAt: string | null;
  createdBy: string;
  createdAt: string;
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
  /** Emails sent today against Gmail's daily limit. */
  emails: UsageMetricView | null;
  /** The last time a scheduled job worked on this company. */
  lastJobAt: string | null;
  errors: OwnerErrorView[];
  invite: { code: string; note: string | null; usedBy: string; usedAt: string } | null;
  support: { id: string; grantedBy: string; reason: string | null; endsAt: string } | null;
  log: OwnerLogEntry[];
}

export const CompanyStatusInput = z.object({
  status: z.enum(["active", "suspended", "closed"]),
  /** Closing asks for the company's name, typed. */
  confirmName: z.string().max(200).optional(),
});

export interface OwnerSignUp {
  id: string;
  companyName: string;
  email: string;
  at: string;
  code: string;
  codeNote: string | null;
  /** Null when the sign-up stopped before the company was made, or the company is gone. */
  company: { id: string; name: string; status: CompanyStatus } | null;
  setup: SetupProgress | null;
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
