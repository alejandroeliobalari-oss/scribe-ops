/**
 * Tab Readings: what a tab lists and which column holds which field.
 * The AI (Workers AI, JSON mode) proposes a reading from the tab's first rows; verifyReading() then
 * checks it against the actual cells and drops anything that doesn't hold up. When the AI isn't
 * available (local dev, outage) header-name rules read the tab instead.
 * The AI never supplies values: extraction reads them from cells (records.ts).
 */
import { z } from "zod";
import {
  PATIENT_HEADER_RE,
  SHEET_FIELDS,
  SHEET_KINDS,
  columnIndex,
  columnLetter,
  normaliseHeader,
  type SheetFieldDef,
  type SheetFieldKey,
  type SheetKind,
  type TabColumn,
} from "@scribe-ops/shared";
import { AI_MODEL, readResponse, type AiRunner } from "../assistant/extract";
import { parseSheetDate } from "./values";

/** A proposed reading before verification. */
export interface ReadingDraft {
  kind: SheetKind | "other";
  headerRow: number;
  columns: { field: SheetFieldKey; column: string }[];
  note: string;
}

export interface VerifiedReading {
  kind: SheetKind | "other";
  headerRow: number;
  columns: TabColumn[];
  note: string;
  warnings: string[];
}

const SAMPLE_ROWS = 12;
const SAMPLE_COLS = 26;
const MAX_HEADER_ROW = 20;

/** Columns whose header (in the first rows) looks like patient information. Never sent, never read. */
export function patientColumns(values: string[][]): Set<number> {
  const out = new Set<number>();
  for (const row of values.slice(0, MAX_HEADER_ROW)) row.forEach((v, i) => PATIENT_HEADER_RE.test(v ?? "") && out.add(i));
  return out;
}

/** The first rows of a tab as text for the model, patient-looking columns blanked. */
export function sampleText(values: string[][]): string {
  const blocked = patientColumns(values);
  const lines: string[] = [];
  values.slice(0, SAMPLE_ROWS).forEach((row, r) => {
    const cells = row
      .slice(0, SAMPLE_COLS)
      .map((v, c) => [columnLetter(c), blocked.has(c) ? "" : String(v ?? "").trim().slice(0, 40)] as const)
      .filter(([, v]) => v);
    if (cells.length) lines.push(`Row ${r + 1}: ${cells.map(([c, v]) => `${c}=${JSON.stringify(v)}`).join(", ")}`);
  });
  return lines.join("\n");
}

function fieldList(): string {
  return SHEET_KINDS.map((k) => `- ${k}: ${SHEET_FIELDS[k].map((f) => `${f.key} (${f.description})`).join("; ")}`).join("\n");
}

const JSON_SCHEMA = {
  type: "object",
  properties: {
    // Order matters: the model writes the note first, which makes it pick the right kind.
    note: { type: "string" },
    kind: { type: "string", enum: [...SHEET_KINDS, "other"] },
    headerRow: { type: "integer" },
    columns: {
      type: "array",
      // Without this the model returns an empty list even for tabs it understood.
      minItems: 1,
      items: { type: "object", properties: { field: { type: "string" }, column: { type: "string" } }, required: ["field", "column"] },
    },
  },
  required: ["note", "kind", "headerRow", "columns"],
} as const;

const RawDraft = z.object({
  kind: z.string(),
  headerRow: z.coerce.number().int(),
  note: z.string().optional().default(""),
  columns: z.array(z.object({ field: z.string(), column: z.string() })).default([]),
});

export function buildReadingPrompt(title: string, values: string[][]): { system: string; user: string } {
  const system = `You read one tab of a Google Sheet for a medical scribe staffing app and say what it lists.
Kinds and their fields:
${fieldList()}
- other: anything else (schedules, notes, totals, instructions, patient lists).
Rules:
- Choose the kind whose records are the rows of this tab. If unsure, choose "other".
- headerRow is the 1-based row that holds the column names; records are the rows below it.
- Map only columns that clearly hold a field of that kind; leave others out. Use the column letter.
- Use name, or firstName and lastName when names are split. Never both.
- Never map anything about patients (names, MRN, dates of birth, diagnoses).
- note: one short line describing the tab.
Answer with JSON only.`;
  const user = `Tab title: ${JSON.stringify(title)}\nFirst rows:\n${sampleText(values) || "(empty)"}`;
  return { system, user };
}

/** Asks the model for a reading. Throws when the call fails or returns nothing usable. */
export async function aiReading(ai: AiRunner, title: string, values: string[][]): Promise<ReadingDraft> {
  const { system, user } = buildReadingPrompt(title, values);
  const out = await ai.run(AI_MODEL, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    response_format: { type: "json_schema", json_schema: JSON_SCHEMA },
    temperature: 0,
    max_tokens: 600,
  });
  const raw = RawDraft.parse(readResponse(out));
  const kind = (SHEET_KINDS as readonly string[]).includes(raw.kind) ? (raw.kind as SheetKind) : "other";
  return {
    kind,
    headerRow: raw.headerRow,
    note: raw.note.slice(0, 160),
    columns: raw.columns.map((c) => ({ field: c.field as SheetFieldKey, column: c.column.trim().toUpperCase() })),
  };
}

const TITLE_HINTS: Record<SheetKind, RegExp> = {
  sites: /site|location|clinic|facilit|hospital/i,
  providers: /provider|physician|doctor|\bmd\b|clinician/i,
  scribes: /scribe|roster|staff|employee|team/i,
};
const NAME_HINTS: Record<SheetKind, string[]> = {
  sites: ["site", "sitename", "location", "clinic", "facility", "hospital"],
  providers: ["provider", "providername", "physician", "doctor"],
  scribes: ["scribe", "scribename", "employee", "employeename"],
};

/** Header-name rules: the best kind and header row by how many fields the headers match. */
export function rulesReading(title: string, values: string[][]): ReadingDraft {
  let best: ReadingDraft & { score: number } = { kind: "other", headerRow: 1, columns: [], note: "", score: 0 };
  const blocked = patientColumns(values);
  for (let r = 0; r < Math.min(10, values.length); r++) {
    const headers = (values[r] ?? []).map((h, i) => (blocked.has(i) ? "" : normaliseHeader(String(h ?? ""))));
    for (const kind of SHEET_KINDS) {
      const used = new Set<number>();
      const columns: ReadingDraft["columns"] = [];
      for (const f of SHEET_FIELDS[kind]) {
        for (const syn of f.synonyms) {
          const i = headers.findIndex((h, idx) => h === normaliseHeader(syn) && !used.has(idx));
          if (i >= 0) {
            used.add(i);
            columns.push({ field: f.key, column: columnLetter(i) });
            break;
          }
        }
      }
      const has = (k: SheetFieldKey) => columns.some((c) => c.field === k);
      if (!has("name") && !(has("firstName") && has("lastName"))) continue;
      const cleaned = has("name") && has("firstName") && has("lastName") ? columns.filter((c) => c.field !== "name") : columns;
      let score = cleaned.length;
      if (TITLE_HINTS[kind].test(title)) score += 2;
      if (headers.some((h) => NAME_HINTS[kind].includes(h))) score += 2;
      if (kind === "sites" && cleaned.length < 2) score -= 1;
      if (score > best.score) best = { kind, headerRow: r + 1, columns: cleaned, note: "", score };
    }
  }
  const { score: _s, ...draft } = best;
  return draft;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function looksLike(def: SheetFieldDef, v: string): boolean {
  switch (def.kind) {
    case "email":
      return EMAIL_RE.test(v);
    case "date":
      return parseSheetDate(v) !== null;
    case "phone":
      return (v.match(/\d/g)?.length ?? 0) >= 7;
    case "sites":
      return !EMAIL_RE.test(v);
    default:
      return !EMAIL_RE.test(v) && !/^[\d\s.,/-]+$/.test(v);
  }
}

/**
 * Checks a proposed reading against the tab's cells. Columns that don't exist, have no header,
 * look like patient information, belong to another kind, or whose cells mostly don't fit the
 * field are dropped with a warning. A reading left without a name becomes "other".
 */
export function verifyReading(draft: ReadingDraft, values: string[][]): VerifiedReading {
  const warnings: string[] = [];
  if (draft.kind === "other") return { kind: "other", headerRow: 1, columns: [], note: draft.note, warnings };
  const kind = draft.kind;
  if (!Number.isInteger(draft.headerRow) || draft.headerRow < 1 || draft.headerRow > MAX_HEADER_ROW || draft.headerRow > values.length) {
    return { kind: "other", headerRow: 1, columns: [], note: draft.note, warnings: [`The header row (${draft.headerRow}) isn't in the tab.`] };
  }
  const header = values[draft.headerRow - 1] ?? [];
  const data = values.slice(draft.headerRow, draft.headerRow + 200);
  const defs = new Map(SHEET_FIELDS[kind].map((f) => [f.key, f]));
  const columns: TabColumn[] = [];
  const usedCols = new Set<number>();
  for (const c of draft.columns) {
    const def = defs.get(c.field);
    const idx = columnIndex(c.column);
    const head = String(header[idx] ?? "").trim();
    if (!def) {
      warnings.push(`Ignored "${c.field}": not a ${kind} field.`);
      continue;
    }
    if (columns.some((x) => x.field === c.field)) continue;
    if (idx < 0 || !head) {
      warnings.push(`Ignored ${def.label}: column ${c.column} has no header in row ${draft.headerRow}.`);
      continue;
    }
    if (PATIENT_HEADER_RE.test(head)) {
      warnings.push(`Ignored column ${c.column} ("${head}"): it may hold patient information.`);
      continue;
    }
    if (usedCols.has(idx)) continue;
    const filled = data.map((r) => String(r[idx] ?? "").trim()).filter(Boolean);
    const fit = filled.filter((v) => looksLike(def, v)).length;
    if (filled.length >= 2 && fit / filled.length < 0.6) {
      warnings.push(`Ignored ${def.label} from column ${c.column} ("${head}"): most cells don't look like a ${def.label.toLowerCase()}.`);
      continue;
    }
    usedCols.add(idx);
    columns.push({ field: c.field, column: columnLetter(idx), header: head });
  }
  const has = (k: SheetFieldKey) => columns.some((c) => c.field === k);
  let finalCols = columns;
  if (has("name") && (has("firstName") || has("lastName"))) finalCols = columns.filter((c) => c.field !== "firstName" && c.field !== "lastName");
  const named = finalCols.some((c) => c.field === "name") || (has("firstName") && has("lastName"));
  if (!named) {
    return { kind: "other", headerRow: draft.headerRow, columns: [], note: draft.note, warnings: [...warnings, `Looks like ${kind}, but no name column could be confirmed.`] };
  }
  return { kind, headerRow: draft.headerRow, columns: finalCols, note: draft.note, warnings };
}

/** Changes when the tab's title or header area changes, so a cached reading is reused until then. */
export function readingSignature(title: string, values: string[][], headerRow: number): string {
  const text = JSON.stringify([title, values.slice(0, Math.max(1, headerRow))]);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36) + ":" + text.length;
}
