/**
 * Admin tools (workstream 8): global search (ADM3), command palette (ADM4), view as (ADM5),
 * cover when away (ADM6), per-division settings (ADM7) and restoring deleted records (ADM9).
 */
import { z } from "zod";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

export const SEARCH_KINDS = ["scribe", "provider", "site", "shift", "task"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  /** Second line, e.g. an email or "Mon Dec 18 · North". */
  detail: string | null;
  /** Where to go in the admin app. */
  href: string;
}

export interface SearchResults {
  q: string;
  hits: SearchHit[];
}

/** Lower-case, accents removed, so "José" matches "jose". */
export function normalizeSearch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Ranks a name against a query: exact 0, starts-with 1, a word starts with it 2, contains 3, no match null. */
export function matchRank(name: string, q: string): number | null {
  const n = normalizeSearch(name);
  const query = normalizeSearch(q);
  if (!query) return null;
  if (n === query) return 0;
  if (n.startsWith(query)) return 1;
  if (n.split(/[\s.,'-]+/).some((w) => w.startsWith(query))) return 2;
  if (n.includes(query)) return 3;
  return null;
}

// ---- View as (ADM5) ----------------------------------------------------

/** Header the web app sends while a senior manager acts as someone else in Roster. */
export const VIEW_AS_HEADER = "x-roster-view-as";

export interface ViewAsTarget {
  userId: string;
  name: string;
  role: string;
  roleLabel: string;
  /** The signed-in person themself (the switch-user list puts them first). */
  you?: boolean;
}

// ---- Cover when away (ADM6) ---------------------------------------------

export const DelegationInput = z
  .object({
    /** The manager who is away; defaults to me. Only senior roles may set it for someone else. */
    fromUserId: z.string().min(1).optional(),
    toUserId: z.string().min(1),
    startsOn: isoDate,
    endsOn: isoDate,
  })
  .refine((d) => d.startsOn <= d.endsOn, { message: "The end date must be on or after the start date", path: ["endsOn"] });
export type DelegationInput = z.infer<typeof DelegationInput>;

export interface DelegationView {
  id: string;
  from: { userId: string; name: string };
  to: { userId: string; name: string };
  startsOn: string;
  endsOn: string;
  /** Today falls in the range. */
  active: boolean;
}

/** Whether a delegation covers a date (inclusive). */
export const delegationActive = (d: { startsOn: string; endsOn: string }, today: string) => d.startsOn <= today && d.endsOn >= today;

// ---- Per-division settings (ADM7) ---------------------------------------

export const DivisionSettingsInput = z.object({
  weeklyHoursLimit: z.number().int().min(1).max(168).nullable(),
  dailyHoursLimit: z.number().int().min(1).max(24).nullable(),
  announcementGroup: z.string().trim().max(80).nullable(),
});
export type DivisionSettingsInput = z.infer<typeof DivisionSettingsInput>;

export interface DivisionSettingsView extends DivisionSettingsInput {
  divisionId: string;
  name: string;
}

/** The overtime limits for a Division: its own where set, else the org's. */
export function limitsFor(
  org: { weeklyHoursLimit: number; dailyHoursLimit: number | null },
  division: { weeklyHoursLimit: number | null; dailyHoursLimit: number | null } | undefined,
): { weeklyHoursLimit: number; dailyHoursLimit: number | null } {
  return {
    weeklyHoursLimit: division?.weeklyHoursLimit ?? org.weeklyHoursLimit,
    dailyHoursLimit: division?.dailyHoursLimit ?? org.dailyHoursLimit,
  };
}

// ---- Restore deleted records (ADM9) -------------------------------------

export const RESTORABLE = ["shift", "provider", "task"] as const;
export type Restorable = (typeof RESTORABLE)[number];

export interface DeletedRecordView {
  id: string;
  entityType: Restorable;
  entityId: string;
  label: string;
  deletedByName: string | null;
  deletedAt: string;
  restoredAt: string | null;
}

/** Deleted records are kept this long, then dropped by the nightly job. */
export const DELETED_KEEP_DAYS = 90;
