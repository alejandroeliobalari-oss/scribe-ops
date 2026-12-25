/**
 * Scribe directory and profiles (docs/adr/0023). Pure rules shared by the API (which enforces
 * them) and both apps (which hide what a user can't use).
 *
 * - A Scribe belongs to one or more Divisions (scribe_divisions, Ale 2026-12-17), set by the
 *   senior roles.
 * - Senior Account Manager and Senior Chief Scribe see and edit every Scribe.
 * - Chief Scribes see every Scribe, but edit only Scribes in a Division they manage.
 *   For any other Scribe they send a Scribe Change Request: the exact field changes plus a
 *   note. It goes to the Chief Scribes of that Scribe's Divisions (or the senior roles when
 *   there are none), and any of them approves it (the change is applied) or declines it.
 * - Scribes see a small directory of active colleagues (name, Divisions, trained Sites, phone
 *   unless hidden,
 *   languages, work email) and everything on file about themselves.
 */
import { z } from "zod";
import type { Role } from "./domain";
import { isManager, seesAllDivisions } from "./access";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

const overlaps = (mine: readonly string[] | null, theirs: readonly string[]) => {
  const set = new Set(mine ?? []);
  return theirs.some((d) => set.has(d));
};

/**
 * Whether a user may edit this Scribe directly. Senior roles: always. A Chief Scribe: Scribes
 * in any Division they manage. A Scribe in no Division is senior-only.
 */
export function canEditScribe(role: Role, myDivisionIds: readonly string[] | null, scribeDivisionIds: readonly string[]): boolean {
  if (seesAllDivisions(role)) return true;
  if (role !== "chief_scribe") return false;
  return overlaps(myDivisionIds, scribeDivisionIds);
}

/** Only senior roles change a Scribe's Divisions (it changes who manages them). */
export function canSetScribeDivision(role: Role): boolean {
  return seesAllDivisions(role);
}

/**
 * Who decides a Scribe Change Request: the Chief Scribes of any of the Scribe's Divisions,
 * else (no Division, or nobody runs them) the senior roles. Senior roles may always decide.
 */
export function canDecideScribeChange(role: Role, myDivisionIds: readonly string[] | null, scribe: { divisionIds: readonly string[] }): boolean {
  if (seesAllDivisions(role)) return true;
  if (!isManager(role)) return false;
  return overlaps(myDivisionIds, scribe.divisionIds);
}

/**
 * What a Change Request may change. Same fields a manager edits on the Scribe form, plus Site
 * Training. Divisions are not here: moving a Scribe is a senior decision.
 */
export const ScribeChangeSet = z
  .object({
    name: z.string().trim().min(1).max(120),
    workEmail: z.string().trim().toLowerCase().email(),
    personalEmail: z.string().trim().email().nullable(),
    phone: z.string().trim().max(40).nullable(),
    startDate: isoDate.nullable(),
    lastDayAvailable: isoDate.nullable(),
    active: z.boolean(),
    soloFrom: isoDate.nullable(),
    onProbation: z.boolean(),
    languages: z.array(z.string().trim().min(1).max(40)).max(10),
    gender: z.enum(["female", "male"]).nullable(),
    siteIds: z.array(z.string().min(1)).max(100),
  })
  .partial()
  .strict();
export type ScribeChangeSet = z.infer<typeof ScribeChangeSet>;
export type ScribeChangeField = keyof ScribeChangeSet;

export const SCRIBE_CHANGE_LABELS: Record<ScribeChangeField, string> = {
  name: "Name",
  workEmail: "Work email",
  personalEmail: "Personal email",
  phone: "Phone",
  startDate: "Start date",
  lastDayAvailable: "Last day available",
  active: "Active",
  soloFrom: "Solo date",
  onProbation: "On probation",
  languages: "Other languages",
  gender: "Gender",
  siteIds: "Site training",
};

const sameValue = (a: unknown, b: unknown) => {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && [...a].sort().join("\u0000") === [...b].sort().join("\u0000");
  return (a ?? null) === (b ?? null);
};

/** Only the fields that actually differ from the Scribe as they are now. Empty = nothing to ask. */
export function scribeChangesFrom(current: { [K in ScribeChangeField]?: unknown }, proposed: ScribeChangeSet): ScribeChangeSet {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(proposed)) {
    if (v === undefined) continue;
    if (!sameValue(current[k as ScribeChangeField], v)) out[k] = v;
  }
  return out as ScribeChangeSet;
}

export const ScribeChangeRequestInput = z.object({
  scribeId: z.string().min(1),
  changes: ScribeChangeSet,
  /** Why, e.g. "Trained at Central ED last week". Free text: wrapped in patientSafe() by the API. */
  note: z.string().trim().max(1000).default(""),
});
export type ScribeChangeRequestInput = z.infer<typeof ScribeChangeRequestInput>;

export const ScribeChangeDecision = z.object({ note: z.string().trim().max(1000).default("") });
export type ScribeChangeDecision = z.infer<typeof ScribeChangeDecision>;

export const SCRIBE_CHANGE_STATUSES = ["pending", "approved", "declined", "withdrawn"] as const;
export type ScribeChangeStatus = (typeof SCRIBE_CHANGE_STATUSES)[number];

/** One field of a request, with the value at the time of asking, for the approver's diff. */
export interface ScribeChangeLine {
  field: ScribeChangeField;
  label: string;
  /** Display text (Site names, "Yes"/"No", dates as YYYY-MM-DD, "None" for empty). */
  from: string;
  to: string;
}

export interface ScribeChangeRequestView {
  id: string;
  scribeId: string;
  scribeName: string;
  /** The Scribe's Divisions now. */
  divisionNames: string[];
  requestedBy: { userId: string; name: string };
  changes: ScribeChangeSet;
  lines: ScribeChangeLine[];
  note: string;
  status: ScribeChangeStatus;
  decidedBy: { userId: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  /** Whether the signed-in user may approve or decline it now. */
  canDecide: boolean;
  /** Whether the signed-in user sent it (and so may withdraw it while pending). */
  mine: boolean;
}

/** Display text for one value of a change line. */
export function describeScribeValue(field: ScribeChangeField, value: unknown, siteName: (id: string) => string = (id) => id): string {
  if (value === null || value === undefined || value === "") return "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (field === "siteIds" && Array.isArray(value)) return value.length ? value.map((id) => siteName(String(id))).sort().join(", ") : "None";
  if (field === "gender") return value === "female" ? "Female" : value === "male" ? "Male" : String(value);
  if (Array.isArray(value)) return value.length ? value.join(", ") : "None";
  return String(value);
}

export function scribeChangeLines(
  current: { [K in ScribeChangeField]?: unknown },
  changes: ScribeChangeSet,
  siteName?: (id: string) => string,
): ScribeChangeLine[] {
  return (Object.keys(SCRIBE_CHANGE_LABELS) as ScribeChangeField[])
    .filter((f) => changes[f] !== undefined)
    .map((field) => ({
      field,
      label: SCRIBE_CHANGE_LABELS[field],
      from: describeScribeValue(field, current[field], siteName),
      to: describeScribeValue(field, changes[field], siteName),
    }));
}

// ---------------------------------------------------------------------------
// Profile views.

export interface ScribeProfileShift {
  id: string;
  startsAt: string;
  endsAt: string;
  siteName: string;
  providerName: string;
}

export interface ScribeProfileStats {
  /** Assigned Shifts worked in the last 30 days (ended). */
  shifts30d: number;
  hours30d: number;
  /** Call-outs in the last 90 days. */
  callOuts90d: number;
  /** Approved time off days in the next 90 days. */
  upcomingTimeOff: { startDate: string; endDate: string }[];
}

/** Everything on file about a Scribe, for the admin profile page (no secrets, no patient info). */
export interface ScribeProfileView {
  /** Profile photo (POR11, docs/adr/0027), or null. */
  photoUrl?: string | null;
  id: string;
  name: string;
  workEmail: string;
  personalEmail: string | null;
  phone: string | null;
  startDate: string | null;
  lastDayAvailable: string | null;
  ldaConfirmedAt: string | null;
  active: boolean;
  soloFrom: string | null;
  onProbation: boolean;
  probationReason: string | null;
  employeeId: string | null;
  languages: string[];
  gender: "female" | "male" | null;
  skills: string[];
  onboardingStage: string | null;
  hasSignedIn: boolean;
  divisions: { id: string; name: string }[];
  /** Chief Scribes of those Divisions: who approves Change Requests. */
  divisionChiefs: { userId: string; name: string }[];
  sites: { id: string; name: string; trainedOn: string | null }[];
  upcomingShifts: ScribeProfileShift[];
  stats: ScribeProfileStats;
  /** Pending Change Requests about this Scribe. */
  pendingRequests: number;
  canEdit: boolean;
  canSetDivision: boolean;
}

/** What a Scribe sees about a colleague in the portal directory: no personal email, LDA or probation. */
export interface PortalDirectoryEntry {
  /** Profile photo (POR11, docs/adr/0027), or null. */
  photoUrl?: string | null;
  id: string;
  name: string;
  workEmail: string;
  /** Null when not on file or the Scribe hid it (Ale, 2026-12-17: phones shown, each Scribe can hide theirs). */
  phone: string | null;
  divisionNames: string[];
  siteNames: string[];
  languages: string[];
  /** True for the signed-in Scribe's own row. */
  me: boolean;
}

/** What a Scribe sees about themselves on Me > On file (read-only; they change contact details elsewhere). */
export interface PortalOnFile {
  name: string;
  workEmail: string;
  employeeId: string | null;
  divisionNames: string[];
  chiefs: string[];
  /** PRT12: the Chief Scribes' names and text numbers, for "Can't make it?". */
  chiefContacts?: { name: string; phone: string | null }[];
  startDate: string | null;
  soloFrom: string | null;
  lastDayAvailable: string | null;
  onProbation: boolean;
  languages: string[];
  skills: string[];
  sites: { name: string; trainedOn: string | null }[];
}
