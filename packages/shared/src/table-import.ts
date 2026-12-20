/**
 * Table import (workstream 2): bring Scribes and future Shifts into Roster from a CSV file,
 * an Excel workbook (.xlsx) or a Google Sheet. The web app reads the file (or asks the API
 * for the Sheet's cells), maps columns (guessImportMapping pre-fills it from header names,
 * including Humanity's usual exports), and sends the rows; the API matches names to Scribes,
 * Providers and Sites and returns a dry-run plan before anything is written. Plus the
 * Duplicate Finder. Columns whose header looks like patient information, notes or comments
 * are never read (PATIENT_HEADER_RE, docs/adr/0004).
 */
import { z } from "zod";
import { PATIENT_HEADER_RE, normaliseHeader } from "./sheets";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

export const IMPORT_KINDS = ["employees", "shifts"] as const;
export const ImportKind = z.enum(IMPORT_KINDS);
export type ImportKind = z.infer<typeof ImportKind>;

/** Where the rows came from; shown in the Activity Log. */
export const IMPORT_SOURCES = ["csv", "excel", "google_sheet"] as const;
export const ImportSource = z.enum(IMPORT_SOURCES);
export type ImportSource = z.infer<typeof ImportSource>;

export interface ImportField {
  key: string;
  label: string;
  help?: string;
  /** Normalised header names (lowercase letters and digits) that suggest this column. */
  aliases: string[];
}

/** Columns of a staff list (Humanity's Staff export works as is). Name OR first + last name is required. */
export const EMPLOYEE_FIELDS = [
  { key: "name", label: "Full name", aliases: ["name", "employee", "employeename", "fullname", "staff", "staffname"] },
  { key: "firstName", label: "First name", aliases: ["firstname", "first", "givenname"] },
  { key: "lastName", label: "Last name", aliases: ["lastname", "last", "surname", "familyname"] },
  { key: "email", label: "Work email", aliases: ["email", "emailaddress", "workemail", "employeeemail"] },
  { key: "phone", label: "Phone", aliases: ["mobile", "mobilephone", "cell", "cellphone", "phone", "phonenumber", "homephone"] },
  { key: "sites", label: "Trained sites", help: "Locations the scribe works at; several can be separated by commas.", aliases: ["locations", "location", "schedules", "sites"] },
  { key: "startDate", label: "Start date", aliases: ["hiredate", "startdate", "datehired", "hired", "employeestartdate"] },
] as const satisfies readonly ImportField[];

/**
 * Columns of a shift list. In Humanity's Shifts export "Position" usually names the Provider
 * and "Schedule"/"Location" the Site. Either a date with start/end times, or full start/end
 * date-times. Excel date and time cells (serial numbers) are read too.
 */
export const SHIFT_FIELDS = [
  { key: "date", label: "Date", aliases: ["date", "shiftdate", "day", "startdate"] },
  { key: "start", label: "Start time", aliases: ["start", "starttime", "from", "timein", "shiftstart"] },
  { key: "end", label: "End time", aliases: ["end", "endtime", "to", "timeout", "shiftend", "enddate"] },
  { key: "employee", label: "Scribe (name)", help: "Empty = an open shift.", aliases: ["employee", "employeename", "name", "staff", "assignedto", "employees", "fullname"] },
  { key: "employeeEmail", label: "Scribe (email)", aliases: ["email", "employeeemail", "emailaddress"] },
  { key: "provider", label: "Provider", help: "In Humanity exports: Position.", aliases: ["position", "positionname", "provider", "doctor", "physician", "role"] },
  { key: "site", label: "Site", help: "In Humanity exports: Schedule or Location.", aliases: ["location", "schedule", "schedulename", "site", "locationname", "clinic", "remotesite"] },
] as const satisfies readonly ImportField[];

export type EmployeeFieldKey = (typeof EMPLOYEE_FIELDS)[number]["key"];
export type ShiftFieldKey = (typeof SHIFT_FIELDS)[number]["key"];

export function importFields(kind: ImportKind): readonly ImportField[] {
  return kind === "employees" ? EMPLOYEE_FIELDS : SHIFT_FIELDS;
}

/** Field key -> column index in the CSV (0-based); null or absent = not in the file. */
export const ImportMapping = z.record(z.string(), z.number().int().min(0).nullable());
export type ImportMapping = z.infer<typeof ImportMapping>;

/** True when a header must never be read (patient information, or free-text notes). */
export function isBlockedHeader(header: string): boolean {
  return PATIENT_HEADER_RE.test(header) || /note|comment|memo/i.test(header);
}

/**
 * Pre-fills the column mapping from header names. Each column is used once; exact alias
 * matches win over later fields. Blocked headers are never mapped.
 */
export function guessImportMapping(kind: ImportKind, headers: string[]): ImportMapping {
  const norm = headers.map(normaliseHeader);
  const used = new Set<number>();
  const out: ImportMapping = {};
  for (const f of importFields(kind)) {
    let hit: number | null = null;
    for (const alias of f.aliases) {
      const i = norm.findIndex((h, idx) => h === alias && !used.has(idx) && !isBlockedHeader(headers[idx]!));
      if (i >= 0) {
        hit = i;
        break;
      }
    }
    if (hit !== null) used.add(hit);
    out[f.key] = hit;
  }
  // "Start Date"/"End Date" columns holding date-times: keep them as start/end, not as the date.
  if (kind === "shifts" && out.date !== null && out.start === null && /start/i.test(headers[out.date!] ?? "")) {
    out.start = out.date!;
    out.date = null;
  }
  return out;
}

/** What is missing from a mapping before the file can be read; empty when it's usable. */
export function mappingProblems(kind: ImportKind, m: ImportMapping): string[] {
  const has = (k: string) => m[k] !== undefined && m[k] !== null;
  const out: string[] = [];
  if (kind === "employees") {
    if (!has("name") && !(has("firstName") && has("lastName"))) out.push("Choose a Full name column, or First and Last name.");
    if (!has("email")) out.push("Choose the Work email column: Roster matches scribes by it.");
  } else {
    if (!has("start") || !has("end")) out.push("Pick Start and End columns.");
    if (!has("provider")) out.push("Choose the provider column.");
  }
  return out;
}

/** Rows of the table, header row first, every cell as text. */
export const ImportRows = z.array(z.array(z.string().max(2000)).max(100)).min(2).max(20_001);

export const TableImportInput = z.object({
  kind: ImportKind,
  source: ImportSource.default("csv"),
  rows: ImportRows,
  mapping: ImportMapping,
  /** Write nothing; return what would happen. */
  dryRun: z.boolean().default(true),
  /** Create Sites (and for Shifts, Providers) that Roster doesn't have yet; otherwise those rows are skipped. */
  createMissing: z.boolean().default(true),
  /** Time zone for new Sites; left out, the company's zone (docs/adr/0068). */
  timezone: z.string().min(1).optional(),
  /** Shifts: only import Shifts on or after this date (default: today). */
  from: isoDate.optional(),
});
export type TableImportInput = z.input<typeof TableImportInput>;

/** A Google Sheet's tabs and the cells of one of them (the first, or the one asked for). */
export interface GoogleSheetTable {
  spreadsheetId: string;
  title: string;
  tabs: { sheetId: number; title: string }[];
  tab: string;
  rows: string[][];
}

export const IMPORT_ACTIONS = ["create", "update", "same", "skip", "problem"] as const;
export type ImportAction = (typeof IMPORT_ACTIONS)[number];

export interface ImportPlanRow {
  /** 1-based row in the file, header = row 1. */
  row: number;
  action: ImportAction;
  /** e.g. "Sam Rivera" or "Dr. Lee · Main Clinic · Mon Dec 18 9:00-17:00 · Sam Rivera". */
  label: string;
  /** Why it is skipped or a problem, or what changes. */
  detail?: string;
}

export interface ImportPlan {
  kind: ImportKind;
  dryRun: boolean;
  /** Counts by action, plus new Sites/Providers the import creates along the way. */
  counts: Record<ImportAction, number> & { newSites: number; newProviders: number };
  /** Names Roster will add (Sites, Providers), shown before applying. */
  newSites: string[];
  newProviders: string[];
  rows: ImportPlanRow[];
}

// ---------------------------------------------------------------------------
// Names and the Duplicate Finder

const TITLES = new Set(["dr", "md", "do", "np", "pa", "pac", "c", "aprn", "fnp", "dnp", "rn", "mr", "mrs", "ms", "jr", "sr", "ii", "iii", "phd", "facp", "facc"]);

/**
 * A person's name for matching: lowercase ASCII words, titles and suffixes dropped,
 * "Last, First" turned around. "Dr. Lee, Ann MD" -> "ann lee".
 */
export function personKey(name: string): string {
  let s = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const comma = s.split(",");
  if (comma.length === 2 && comma[1]!.trim()) {
    const after = comma[1]!.trim().split(/\s+/).filter((w) => !TITLES.has(w.replace(/[^a-z]/g, "")));
    // "Lee, MD" is a suffix, not "Last, First".
    if (after.length) s = `${comma[1]} ${comma[0]}`;
  }
  return s
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !TITLES.has(w))
    .join(" ");
}

/** Words of a name, sorted, so "Ann Lee" and "Lee Ann" compare equal. */
export function nameTokensKey(name: string): string {
  return personKey(name).split(" ").filter(Boolean).sort().join(" ");
}

/** Edit distance, capped: returns max+1 as soon as it is exceeded. */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

export const DUPLICATE_REASONS = ["same_email", "same_phone", "same_name", "similar_name"] as const;
export type DuplicateReason = (typeof DUPLICATE_REASONS)[number];
export const DUPLICATE_REASON_LABELS: Record<DuplicateReason, string> = {
  same_email: "Same email",
  same_phone: "Same phone",
  same_name: "Same name",
  similar_name: "Similar name",
};

export interface DuplicateCandidate {
  id: string;
  name: string;
  emails?: (string | null | undefined)[];
  phone?: string | null;
}

export interface DuplicatePair {
  a: { id: string; name: string };
  b: { id: string; name: string };
  reasons: DuplicateReason[];
}

/**
 * Names one typo apart: the same number of words (sorted), all equal but one, and that one
 * at least 4 letters long and one edit away ("Riviera"/"Rivera"; not "Jo"/"Bo").
 */
function similarNames(a: string, b: string): boolean {
  const x = a.split(" ").filter(Boolean);
  const y = b.split(" ").filter(Boolean);
  if (x.length !== y.length || x.length === 0) return false;
  let diffs = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] === y[i]) continue;
    if (++diffs > 1 || Math.min(x[i]!.length, y[i]!.length) < 4 || editDistance(x[i]!, y[i]!, 1) > 1) return false;
  }
  return diffs === 1;
}

const digits = (p: string | null | undefined) => {
  const d = (p ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
};

/**
 * Pairs of records that look like the same person: same email or phone, the same name
 * (ignoring titles, order and punctuation), or names one or two letters apart.
 */
export function findDuplicates(people: readonly DuplicateCandidate[]): DuplicatePair[] {
  const out: DuplicatePair[] = [];
  const prepared = people.map((p) => ({
    p,
    emails: new Set((p.emails ?? []).filter((e): e is string => !!e?.trim()).map((e) => e.trim().toLowerCase())),
    phone: digits(p.phone),
    key: nameTokensKey(p.name),
  }));
  for (let i = 0; i < prepared.length; i++) {
    for (let j = i + 1; j < prepared.length; j++) {
      const x = prepared[i]!;
      const y = prepared[j]!;
      const reasons: DuplicateReason[] = [];
      if ([...x.emails].some((e) => y.emails.has(e))) reasons.push("same_email");
      if (x.phone && x.phone === y.phone) reasons.push("same_phone");
      if (x.key && x.key === y.key) reasons.push("same_name");
      else if (similarNames(x.key, y.key)) reasons.push("similar_name");
      if (reasons.length) out.push({ a: { id: x.p.id, name: x.p.name }, b: { id: y.p.id, name: y.p.name }, reasons });
    }
  }
  return out;
}

export interface DuplicateReport {
  scribes: DuplicatePair[];
  providers: DuplicatePair[];
  sites: DuplicatePair[];
}
