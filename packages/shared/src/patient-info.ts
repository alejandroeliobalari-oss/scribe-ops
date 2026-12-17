/**
 * Patient-info guard (docs/adr/0004, docs/adr/0013). Roster never holds patient information, so
 * every free-text field, upload and pasted message is checked before it is saved or read.
 *
 * - "block": almost certainly patient data (record numbers, SSNs, a birth date next to a
 *   name or a DOB label). The API refuses the write with 422 patient_info.
 * - "warn": looks like it could be (a patient's name, an age, a birth-year date). The web app
 *   shows the warning as you type; the API lets it through.
 *
 * The checks are deliberately narrow so normal Roster text (shift dates like 12/18/2026,
 * "Dr. Lee", "+$50 bonus", "PT shift") passes. Pure functions: the API and the web app share them.
 *
 * How to use it:
 * - Zod input schema: `notes: patientSafe(z.string().max(500)).optional()`.
 * - Upload or pasted text: `checkUpload({ filename, text })` / `checkPatientInfo(text)` and
 *   refuse when `blocks(findings)`; the API helper is `assertNoPatientInfo()` in apps/api/src/ops/patient-info.ts.
 * - Web: `<NoPatientInfo value={text} />` shows the warning and any live findings.
 */
import { z } from "zod";

export type PatientInfoSeverity = "block" | "warn";
export type PatientInfoKind = "ssn" | "record_number" | "birth_date" | "name_with_birth_date" | "patient_name" | "age" | "birth_year_date";

export interface PatientInfoFinding {
  kind: PatientInfoKind;
  severity: PatientInfoSeverity;
  /** Plain-English reason, shown to the user. Never echoes the matched text back. */
  message: string;
}

/** The Zod issue code-like marker the API looks for to answer 422 patient_info. */
export const PATIENT_INFO_ISSUE = "patient_info";

/** Case-insensitive without the i flag, so the name checks around it stay case-sensitive. */
const ci = (s: string) => s.replace(/[a-z]/g, (ch) => `[${ch}${ch.toUpperCase()}]`);
const MONTHS = ci("jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?");
/** 3/4/1962, 03-04-62, 1962-03-04, March 4, 1962, 4 Mar 1962. */
const DATE = `(?:\\d{1,2}[\\/.\\-]\\d{1,2}[\\/.\\-]\\d{2,4}|\\d{4}-\\d{1,2}-\\d{1,2}|(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{2,4}|\\d{1,2}\\s+(?:${MONTHS})\\.?,?\\s+\\d{2,4})`;
const DATE_RE = new RegExp(DATE, "gi");

const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b/;
/** MRN 1234567, Medical record #: A123456, chart no. 99887, acct # 5551234, FIN 1234567, CSN: 123456. */
const RECORD_RE =
  /\b(?:MRN|M\.R\.N\.?|med(?:ical)?\.?\s*rec(?:ord)?s?(?:\s*(?:no\.?|number|#))?|chart\s*(?:no\.?|number|#)|acc(?:oun)?t\.?\s*(?:no\.?|number|#)|FIN|CSN|HAR|encounter\s*(?:no\.?|number|#|id)|patient\s*(?:id|no\.?|number|#))\s*[:#=-]?\s*[A-Z]{0,3}\d{5,}/i;
const DOB_LABEL_RE = new RegExp(`\\b(?:DOB|D\\.O\\.B\\.?|date\\s+of\\s+birth|birth\\s*date|b-?day|born(?:\\s+on)?)\\s*[:\\-=]?\\s*${DATE}`, "i");
/** Two capitalised words (optionally "Last, First"), then a date within a few characters. */
const NAME_DATE_RE = new RegExp(`\\b[A-Z][a-z'\\-]+,?\\s+(?:[A-Z]\\.?\\s+)?[A-Z][a-z'\\-]+\\s*(?:[,(:\\-–]|\\s)\\s*(${DATE})`, "g");
const PATIENT_NAME_RE = /\b(?:[Pp]atient|PATIENT|[Pp]t\.?|PT\.?)(?:\s+name)?\s*[:\-]?\s+(?:(?:Mr|Mrs|Ms|Miss)\.?\s+)?([A-Z][a-z'\-]+)(?:\s+[A-Z][a-z'\-]+)?/;
const AGE_RE = /\b\d{1,3}\s*(?:yo|y\/o|y\.o\.|yrs?\s+old|years?[\s-]old)\b|\b\d{1,3}\s*(?:yo|y\/o)\s*[MF]\b|\b\d{1,3}\s?[MF]\s+(?:with|w\/|presents?)\b/i;

/** Capitalised words that follow "PT"/"Patient" in normal scheduling text. */
const NOT_A_NAME = new Set([
  "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December",
  "Portal", "Care", "Experience", "Access", "Services", "Satisfaction", "Flow", "Volume", "Load", "Schedule", "Shift", "Shifts", "Coverage", "Clinic", "Center", "Room", "Rooms", "Visits", "Visit",
  "Dr", "Doctor", "Scribe", "Provider", "Roster", "Training", "Orientation", "AM", "PM",
]);

function birthLikeYear(dateText: string, now: Date): boolean {
  const four = dateText.match(/\b(1[89]\d\d|20\d\d)\b/);
  if (four) {
    const y = Number(four[1]);
    return y >= 1900 && y <= now.getUTCFullYear() - 14;
  }
  // Two-digit years (3/4/62) are ambiguous; treat 30-99 as last century, i.e. a birth year.
  const two = dateText.match(/[\/.\-](\d{2})$/) ?? dateText.match(/\s(\d{2})$/);
  return !!two && Number(two[1]) >= 30;
}

/** All findings in a piece of text, most serious first. Empty when the text looks fine. */
export function checkPatientInfo(text: string | null | undefined, now: Date = new Date()): PatientInfoFinding[] {
  if (!text) return [];
  const out: PatientInfoFinding[] = [];
  const add = (kind: PatientInfoKind, severity: PatientInfoSeverity, message: string) => {
    if (!out.some((f) => f.kind === kind)) out.push({ kind, severity, message });
  };

  if (SSN_RE.test(text)) add("ssn", "block", "Looks like a Social Security number.");
  if (RECORD_RE.test(text)) add("record_number", "block", "Looks like a medical record, chart, account or encounter number.");
  if (DOB_LABEL_RE.test(text)) add("birth_date", "block", "Looks like a date of birth.");
  if ([...text.matchAll(NAME_DATE_RE)].some((m) => birthLikeYear(m[1] ?? "", now))) add("name_with_birth_date", "block", "Looks like a person's name with a birth date.");

  const pn = text.match(PATIENT_NAME_RE);
  if (pn && pn[1] && !NOT_A_NAME.has(pn[1])) add("patient_name", "warn", "Looks like a patient's name.");
  if (AGE_RE.test(text)) add("age", "warn", "Looks like a patient's age.");
  if (!out.some((f) => f.kind === "birth_date" || f.kind === "name_with_birth_date")) {
    for (const m of text.matchAll(DATE_RE)) {
      if (birthLikeYear(m[0], now)) {
        add("birth_year_date", "warn", "Has a date from a birth-year range.");
        break;
      }
    }
  }
  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "block" ? -1 : 1));
}

/** True when any finding must stop the write. */
export function blocks(findings: readonly PatientInfoFinding[]): boolean {
  return findings.some((f) => f.severity === "block");
}

/**
 * Uploads: the file name, plus the text for text-like files (txt, csv, md, json, html).
 * PDFs and images can't be read here, so the upload area keeps its warning.
 */
export function checkUpload(input: { filename: string; text?: string | null }, now: Date = new Date()): PatientInfoFinding[] {
  const name = input.filename.replace(/[_]+/g, " ").replace(/\.[a-z0-9]{1,5}$/i, "");
  const merged = [...checkPatientInfo(name, now), ...checkPatientInfo(input.text ?? "", now)];
  const seen = new Set<string>();
  return merged.filter((f) => (seen.has(f.kind) ? false : (seen.add(f.kind), true)));
}

const TEXT_TYPES = /^(text\/|application\/(json|csv|xml))/;
/** Whether an upload's bytes can be scanned as text. */
export function isTextUpload(contentType: string | null | undefined, filename: string): boolean {
  return TEXT_TYPES.test(contentType ?? "") || /\.(txt|csv|md|json|html?|tsv)$/i.test(filename);
}

/**
 * Wrap a Zod string schema so block-level findings fail validation. The API turns the issue
 * into 422 { error: "patient_info", findings }.
 */
export function patientSafe<T extends z.ZodType<string>>(schema: T): T {
  return schema.superRefine((value, ctx) => {
    const findings = checkPatientInfo(value).filter((f) => f.severity === "block");
    if (findings.length) {
      ctx.addIssue({
        code: "custom",
        message: `Remove patient information: ${findings.map((f) => f.message).join(" ")}`,
        params: { [PATIENT_INFO_ISSUE]: findings },
      });
    }
  }) as unknown as T;
}

export const PatientInfoError = z.object({
  error: z.literal("patient_info"),
  /** Which input fields were refused, when known (e.g. ["notes"]). */
  fields: z.array(z.string()),
  findings: z.array(z.object({ kind: z.string(), severity: z.enum(["block", "warn"]), message: z.string() })),
});
export type PatientInfoError = z.infer<typeof PatientInfoError>;
