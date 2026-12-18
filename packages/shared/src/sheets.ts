/**
 * Google Sheets as sources for the Provider directory, the Scribe roster and Sites.
 * Owned by the "Sheet sync" thread.
 *
 * Ale connects spreadsheets. When Ale presses Check, the AI reads each tab and says what it lists
 * (providers, scribes, sites or something else) and which column holds which field: a Tab Reading.
 * The app then reads every value straight from its cell, validates it, and keeps the cell as its
 * provenance, so nothing the AI invents can reach the app. A Sheet Preview lists the new and changed
 * records; nothing changes until Ale applies it (app is the master record, docs/adr/0003, 0006).
 * People and Sites that disappear from a Sheet are flagged "Not in Sheet", never deactivated.
 */
import { z } from "zod";

export const SHEET_KINDS = ["sites", "providers", "scribes"] as const;
export const SheetKind = z.enum(SHEET_KINDS);
export type SheetKind = z.infer<typeof SheetKind>;

export const SHEET_KIND_LABEL: Record<SheetKind, string> = { sites: "Sites", providers: "Providers", scribes: "Scribes" };

export type SheetFieldKey =
  | "name"
  | "firstName"
  | "lastName"
  | "email"
  | "workEmail"
  | "personalEmail"
  | "phone"
  | "specialty"
  | "startDate"
  | "lastDayAvailable"
  | "sites"
  | "address";

export type SheetFieldKind = "text" | "email" | "date" | "phone" | "sites";

export interface SheetFieldDef {
  key: SheetFieldKey;
  label: string;
  kind: SheetFieldKind;
  /** What the AI is told the field means. */
  description: string;
  /** Header names (normalised: lowercase letters and digits) that suggest this field, for the rules fallback. */
  synonyms: string[];
}

const NAME: SheetFieldDef[] = [
  { key: "name", label: "Name", kind: "text", description: "full name in one column", synonyms: ["name", "fullname"] },
  { key: "firstName", label: "First name", kind: "text", description: "first/given name, when names are split", synonyms: ["firstname", "first", "givenname"] },
  { key: "lastName", label: "Last name", kind: "text", description: "last/family name, when names are split", synonyms: ["lastname", "last", "surname", "familyname"] },
];
const PHONE: SheetFieldDef = { key: "phone", label: "Phone", kind: "phone", description: "phone number", synonyms: ["phone", "phonenumber", "cell", "mobile", "cellphone"] };

export const SHEET_FIELDS: Record<SheetKind, SheetFieldDef[]> = {
  sites: [
    { key: "name", label: "Name", kind: "text", description: "clinic or hospital name", synonyms: ["site", "sitename", "name", "location", "clinic", "facility", "hospital"] },
    { key: "address", label: "Address", kind: "text", description: "street address", synonyms: ["address", "streetaddress", "location address"] },
  ],
  providers: [
    { ...NAME[0]!, description: "provider's full name (e.g. Dr. Ana Lopez)", synonyms: ["name", "fullname", "provider", "providername", "physician", "doctor"] },
    NAME[1]!,
    NAME[2]!,
    { key: "email", label: "Email", kind: "email", description: "provider's email", synonyms: ["email", "emailaddress", "provideremail", "workemail"] },
    PHONE,
    { key: "specialty", label: "Specialty", kind: "text", description: "medical specialty or department", synonyms: ["specialty", "speciality", "department", "dept", "service"] },
    { key: "sites", label: "Sites", kind: "sites", description: "site(s) the provider works at, by name", synonyms: ["sites", "site", "location", "locations", "clinic", "clinics", "facility"] },
  ],
  scribes: [
    { ...NAME[0]!, description: "scribe's full name", synonyms: ["name", "fullname", "scribe", "scribename", "employee", "employeename"] },
    NAME[1]!,
    NAME[2]!,
    { key: "workEmail", label: "Work email", kind: "email", description: "company work email (usually @scribeamerica.com)", synonyms: ["workemail", "scribeamericaemail", "saemail", "companyemail", "email", "emailaddress"] },
    { key: "personalEmail", label: "Personal email", kind: "email", description: "personal email (gmail etc.)", synonyms: ["personalemail", "personal", "homeemail", "gmail"] },
    PHONE,
    { key: "startDate", label: "Start date", kind: "date", description: "date the scribe started / was hired", synonyms: ["startdate", "start", "hiredate", "datehired", "hired"] },
    { key: "lastDayAvailable", label: "Last day available", kind: "date", description: "last day before leaving (LDA)", synonyms: ["lda", "lastdayavailable", "lastday", "lastdate"] },
    { key: "sites", label: "Trained sites", kind: "sites", description: "site(s) the scribe is trained for, by name", synonyms: ["sites", "site", "trainedsites", "training", "location", "locations", "clinic"] },
  ],
};

/** Headers that may hold patient information. Never read, whatever the AI says (docs/adr/0004). */
export const PATIENT_HEADER_RE = /patient|\bpt\b|mrn|medical record|dob|date of birth|birth ?date|diagnos|ssn|social security|insurance|chart/i;

/** Lowercase letters and digits only, for comparing headers. */
export function normaliseHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** 0 -> A, 25 -> Z, 26 -> AA. */
export function columnLetter(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** A -> 0, AA -> 26; -1 when not a column. */
export function columnIndex(letter: string): number {
  if (!/^[A-Z]{1,3}$/i.test(letter)) return -1;
  return letter.toUpperCase().split("").reduce((n, ch) => n * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
}

/** Spreadsheet id and tab id (gid) from a Google Sheets link, or a bare spreadsheet id. */
export function parseSpreadsheetLink(input: string): { spreadsheetId: string; sheetId: number | null } | null {
  const text = input.trim();
  const m = text.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/);
  const spreadsheetId = m?.[1] ?? (/^[a-zA-Z0-9_-]{20,}$/.test(text) ? text : null);
  if (!spreadsheetId) return null;
  const gid = text.match(/[#?&]gid=(\d+)/);
  return { spreadsheetId, sheetId: gid ? Number(gid[1]) : null };
}

/** Link to a spreadsheet, a tab, or one cell of a tab. */
export function spreadsheetUrl(spreadsheetId: string, sheetId?: number | null, cell?: string): string {
  const hash = sheetId != null ? `#gid=${sheetId}${cell ? `&range=${cell}` : ""}` : "";
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit${hash}`;
}

// ---- Tab Readings ------------------------------------------------------------

export interface TabColumn {
  field: SheetFieldKey;
  /** Column letter, e.g. "C". */
  column: string;
  header: string;
}

/** How a tab was read: by the AI, or by header-name rules when the AI isn't available. */
export interface TabReading {
  sourceId: string;
  spreadsheetTitle: string;
  sheetId: number;
  title: string;
  /** Tab order in the spreadsheet. */
  position: number;
  kind: SheetKind | "other";
  /** 1-based row holding the column headers. */
  headerRow: number;
  columns: TabColumn[];
  by: "ai" | "rules";
  /** One line from the reader, e.g. "Scribe roster with names, emails and trained sites". */
  note: string;
  /** Ale switched this tab off. */
  excluded: boolean;
  /** Problems with the reading itself, e.g. a column the app rejected. */
  warnings: string[];
}

/** Where a value came from. */
export interface Provenance {
  sourceId: string;
  spreadsheetTitle: string;
  sheetId: number;
  sheetTitle: string;
  /** A1 cell, e.g. "C4". */
  cell: string;
  url: string;
}

// ---- Sources -------------------------------------------------------------------

export const SheetConnectInput = z.object({ link: z.string().min(1) });
export const SheetTabsInput = z.object({ excludedSheetIds: z.array(z.number().int().nonnegative()).max(200) });

export interface SheetSource {
  id: string;
  spreadsheetId: string;
  title: string;
  url: string;
  excludedSheetIds: number[];
  /** Latest Tab Readings, from the last Check (empty before the first). */
  tabs: TabReading[];
  lastCheckedAt: string | null;
  lastAppliedAt: string | null;
}

// ---- Preview / apply --------------------------------------------------------------

export interface SheetFieldChange {
  field: SheetFieldKey;
  label: string;
  from: string | null;
  to: string;
  source: Provenance;
}

export interface SheetChange {
  /** Stable for the same record and values; apply only takes changes whose key still matches. */
  key: string;
  target: SheetKind;
  kind: "create" | "update";
  entityId: string | null;
  name: string;
  /** Rows the record was read from (one person can appear on several tabs). */
  sources: Provenance[];
  changes: SheetFieldChange[];
  /** Why this record can't be applied (e.g. invalid email, conflicting values). Empty when it can. */
  problems: string[];
}

export interface SheetPreview {
  checkedAt: string;
  tabs: TabReading[];
  recordsRead: Record<SheetKind, number>;
  unchanged: Record<SheetKind, number>;
  /** Sites first, then providers, then scribes. */
  changes: SheetChange[];
  /** Linked at an earlier apply, missing from the Sheets now. */
  notInSheet: { target: SheetKind; entityId: string; name: string }[];
  warnings: string[];
}

export const SheetApplyInput = z.object({ keys: z.array(z.string()).max(10000) });

export interface SheetApplyResult {
  created: number;
  updated: number;
  /** Selected changes no longer in the Sheets as previewed (they changed since the Check). */
  skipped: number;
  notInSheet: number;
  at: string;
}

/** Ids flagged "Not in Sheet", per directory. */
export interface SheetFlags {
  sites: string[];
  providers: string[];
  scribes: string[];
}

/** One field of a Provider, Scribe or Site and the cell it was last applied from. */
export interface FieldProvenance {
  field: SheetFieldKey;
  label: string;
  value: string;
  source: Provenance;
  appliedAt: string;
}
