/**
 * Google Sheet sources for the Provider directory and the Scribe roster.
 * Owned by the "Sheet sync" thread.
 *
 * One tab of one spreadsheet can feed each directory. Ale maps the tab's columns to fields; a sync
 * builds a Sheet Preview (new and changed rows) and nothing changes until Ale applies it, because the
 * app is the master record (docs/adr/0003). Rows that later disappear from the Sheet are flagged
 * "Not in Sheet", never deactivated. Only mapped columns are read into the app (docs/adr/0004).
 */
import { z } from "zod";

export const SHEET_TARGETS = ["providers", "scribes"] as const;
export const SheetTarget = z.enum(SHEET_TARGETS);
export type SheetTarget = z.infer<typeof SheetTarget>;

export const SHEET_TARGET_LABEL: Record<SheetTarget, string> = {
  providers: "Provider directory",
  scribes: "Scribe roster",
};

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
  | "sites";

export type SheetFieldKind = "text" | "email" | "date" | "sites";

export interface SheetFieldDef {
  key: SheetFieldKey;
  label: string;
  kind: SheetFieldKind;
  /** Header names (normalised: lowercase letters and digits) that suggest this field. */
  synonyms: string[];
  hint?: string;
}

const NAME_FIELDS: SheetFieldDef[] = [
  { key: "name", label: "Full name", kind: "text", synonyms: ["name", "fullname"], hint: "Or map First and Last name instead." },
  { key: "firstName", label: "First name", kind: "text", synonyms: ["firstname", "first", "givenname"] },
  { key: "lastName", label: "Last name", kind: "text", synonyms: ["lastname", "last", "surname", "familyname"] },
];
const SITES_HINT = "Site names separated by commas; names must match Sites in the app.";

export const SHEET_FIELDS: Record<SheetTarget, SheetFieldDef[]> = {
  providers: [
    { ...NAME_FIELDS[0]!, synonyms: ["name", "fullname", "provider", "providername", "physician", "doctor"] },
    NAME_FIELDS[1]!,
    NAME_FIELDS[2]!,
    { key: "email", label: "Email", kind: "email", synonyms: ["email", "emailaddress", "provideremail", "workemail"] },
    { key: "phone", label: "Phone", kind: "text", synonyms: ["phone", "phonenumber", "cell", "mobile", "cellphone"] },
    { key: "specialty", label: "Specialty", kind: "text", synonyms: ["specialty", "speciality", "department", "dept", "service"] },
    { key: "sites", label: "Sites", kind: "sites", synonyms: ["sites", "site", "location", "locations", "clinic", "clinics", "facility"], hint: SITES_HINT },
  ],
  scribes: [
    { ...NAME_FIELDS[0]!, synonyms: ["name", "fullname", "scribe", "scribename", "employee", "employeename"] },
    NAME_FIELDS[1]!,
    NAME_FIELDS[2]!,
    {
      key: "workEmail",
      label: "Work email",
      kind: "email",
      synonyms: ["workemail", "scribeamericaemail", "saemail", "companyemail", "email", "emailaddress"],
      hint: "The @scribeamerica.com address. Needed to add new scribes.",
    },
    { key: "personalEmail", label: "Personal email", kind: "email", synonyms: ["personalemail", "personal", "homeemail", "gmail"] },
    { key: "phone", label: "Phone", kind: "text", synonyms: ["phone", "phonenumber", "cell", "mobile", "cellphone"] },
    { key: "startDate", label: "Start date", kind: "date", synonyms: ["startdate", "start", "hiredate", "datehired", "hired"] },
    { key: "lastDayAvailable", label: "Last Day Available", kind: "date", synonyms: ["lda", "lastdayavailable", "lastday", "lastdate"] },
    { key: "sites", label: "Trained sites", kind: "sites", synonyms: ["sites", "site", "trainedsites", "training", "location", "locations", "clinic"], hint: SITES_HINT },
  ],
};

/** Column header text per field. A field left out is not read from the Sheet. */
export const SheetMapping = z.record(z.string(), z.string().min(1));
export type SheetMapping = Partial<Record<SheetFieldKey, string>>;

/** Lowercase letters and digits only, for comparing headers and names. */
export function normaliseHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Problems that stop a mapping being saved; empty when it is usable. */
export function mappingProblems(target: SheetTarget, mapping: SheetMapping): string[] {
  const out: string[] = [];
  const allowed = new Set(SHEET_FIELDS[target].map((f) => f.key));
  for (const k of Object.keys(mapping)) if (!allowed.has(k as SheetFieldKey)) out.push(`Unknown field "${k}".`);
  if (!mapping.name && !(mapping.firstName && mapping.lastName)) out.push("Map Full name, or both First name and Last name.");
  if (mapping.name && (mapping.firstName || mapping.lastName)) out.push("Map Full name or First/Last name, not both.");
  if (target === "scribes" && !mapping.workEmail) out.push("Map Work email: it identifies each scribe.");
  return out;
}

/** Suggests a column for each field from the header names. Each header is used at most once. */
export function guessMapping(target: SheetTarget, headers: string[]): SheetMapping {
  const used = new Set<string>();
  const out: SheetMapping = {};
  const norm = headers.map((h) => ({ raw: h, n: normaliseHeader(h) })).filter((h) => h.n);
  for (const field of SHEET_FIELDS[target]) {
    for (const syn of field.synonyms) {
      const hit = norm.find((h) => h.n === syn && !used.has(h.raw));
      if (hit) {
        out[field.key] = hit.raw;
        used.add(hit.raw);
        break;
      }
    }
  }
  // A full-name column wins over first/last when both exist.
  if (out.name && (out.firstName || out.lastName)) {
    if (out.firstName && out.lastName) delete out.name;
    else {
      delete out.firstName;
      delete out.lastName;
    }
  }
  return out;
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

export function spreadsheetUrl(spreadsheetId: string, sheetId?: number | null): string {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit${sheetId != null ? `#gid=${sheetId}` : ""}`;
}

// ---- API bodies -----------------------------------------------------------

export const SheetInspectInput = z.object({ link: z.string().min(1) });

export interface SheetTab {
  sheetId: number;
  title: string;
  rowCount: number;
}

export interface SheetInspectResult {
  spreadsheetId: string;
  title: string;
  tabs: SheetTab[];
  /** The tab named in the link (gid), if any. */
  linkedSheetId: number | null;
}

export const SheetHeadersInput = z.object({
  spreadsheetId: z.string().min(1),
  sheetId: z.number().int().nonnegative(),
  headerRow: z.number().int().min(1).max(50),
});

export interface SheetHeadersResult {
  headers: string[];
  /** One example value per header (first data row with a value), shown to help mapping; never stored. */
  examples: Record<string, string>;
  dataRows: number;
}

export const SheetSourceInput = SheetHeadersInput.extend({ mapping: SheetMapping });
export type SheetSourceInput = z.infer<typeof SheetSourceInput>;

export interface SheetSource {
  id: string;
  target: SheetTarget;
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetId: number;
  sheetTitle: string;
  headerRow: number;
  mapping: SheetMapping;
  url: string;
  lastAppliedAt: string | null;
  lastResult: SheetApplyResult | null;
  /** People linked to this Sheet who were missing from it at the last apply. */
  notInSheetCount: number;
}

export interface SheetFieldChange {
  field: SheetFieldKey | "name";
  label: string;
  from: string | null;
  to: string;
}

export interface SheetChange {
  /** Stable for the same row and values; apply only takes changes whose key still matches. */
  key: string;
  kind: "create" | "update";
  entityId: string | null;
  name: string;
  /** 1-based row number in the Sheet. */
  row: number;
  changes: SheetFieldChange[];
  /** Why this row can't be applied (e.g. invalid email). Empty when it can. */
  problems: string[];
}

export interface SheetPreview {
  target: SheetTarget;
  sheetTitle: string;
  rowsRead: number;
  unchanged: number;
  changes: SheetChange[];
  /** People linked to this Sheet at an earlier apply who are no longer in it. */
  notInSheet: { entityId: string; name: string }[];
  /** Notes about the whole Sheet, e.g. site names the app doesn't know. */
  warnings: string[];
}

export const SheetApplyInput = z.object({ keys: z.array(z.string()).max(5000) });

export interface SheetApplyResult {
  created: number;
  updated: number;
  /** Selected changes no longer in the Sheet as previewed (the Sheet changed since). */
  skipped: number;
  notInSheet: number;
  at: string;
}

/** Ids of people flagged "Not in Sheet", per directory. */
export interface SheetFlags {
  providers: string[];
  scribes: string[];
}
