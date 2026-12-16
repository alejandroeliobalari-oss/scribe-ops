/**
 * Turns the rows of a Sheet tab into a Sheet Preview against the current directory. Pure: no I/O.
 *
 * Rules:
 * - Only mapped columns are read. An empty cell means "leave as is", never "clear".
 * - A row is matched to a person by, in order: the link from an earlier apply, email
 *   (providers: email; scribes: work email), then a unique name.
 * - A person linked at an earlier apply whose row is gone is reported as Not in Sheet.
 */
import {
  SHEET_FIELDS,
  normaliseHeader,
  type SheetChange,
  type SheetFieldChange,
  type SheetFieldKey,
  type SheetMapping,
  type SheetPreview,
  type SheetTarget,
} from "@scribe-ops/shared";

export interface ExistingPerson {
  id: string;
  name: string;
  /** providers.email or scribes.workEmail */
  email: string | null;
  fields: Partial<Record<SheetFieldKey, string | null>>;
  siteIds: string[];
}

export interface ExistingLink {
  entityId: string;
  matchKey: string;
}

export interface DiffInput {
  target: SheetTarget;
  sheetTitle: string;
  headerRow: number;
  /** All values of the tab, row-major, starting at row 1. */
  values: string[][];
  mapping: SheetMapping;
  people: ExistingPerson[];
  links: ExistingLink[];
  sites: { id: string; name: string }[];
}

/** Values to write for one applied row, keyed like the directory tables. */
export interface RowValues {
  name: string;
  email?: string;
  workEmail?: string;
  personalEmail?: string;
  phone?: string;
  specialty?: string;
  startDate?: string;
  lastDayAvailable?: string;
  /** Replaces the person's sites / Site Trainings when present. */
  siteIds?: string[];
}

export interface DiffRow {
  change: SheetChange | null;
  /** Matched person, or null for a new one. */
  entityId: string | null;
  matchKey: string;
  values: RowValues;
}

export interface DiffResult {
  preview: SheetPreview;
  rows: DiffRow[];
}

export class MappingError extends Error {
  constructor(public missingColumns: string[]) {
    super(`Columns not found in the Sheet: ${missingColumns.join(", ")}`);
    this.name = "MappingError";
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export function normaliseName(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/** YYYY-MM-DD from the date formats Sheets shows by default (US first), or null if unreadable. */
export function parseSheetDate(raw: string): string | null {
  const s = raw.trim();
  const pad = (n: number) => String(n).padStart(2, "0");
  const valid = (y: number, m: number, d: number) => {
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
  };
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return valid(+m[1]!, +m[2]!, +m[3]!);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const y = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!;
    return valid(y, +m[1]!, +m[2]!);
  }
  m = s.match(/^(?:[a-z]+,?\s+)?([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/i);
  if (m) {
    const mi = MONTHS.indexOf(m[1]!.toLowerCase());
    return mi < 0 ? null : valid(+m[3]!, mi + 1, +m[2]!);
  }
  m = s.match(/^(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/i);
  if (m) {
    const mi = MONTHS.indexOf(m[2]!.toLowerCase());
    return mi < 0 ? null : valid(+m[3]!, mi + 1, +m[1]!);
  }
  return null;
}

/** Small stable hash (FNV-1a, 2 rounds) for change keys. */
function hash(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

export function diffSheet(input: DiffInput): DiffResult {
  const { target, mapping, values, headerRow } = input;
  const defs = SHEET_FIELDS[target];
  const header = (values[headerRow - 1] ?? []).map((h) => String(h ?? "").trim());
  const col = new Map<SheetFieldKey, number>();
  const missingCols: string[] = [];
  for (const def of defs) {
    const name = mapping[def.key];
    if (!name) continue;
    let i = header.indexOf(name);
    if (i < 0) i = header.findIndex((h) => normaliseHeader(h) === normaliseHeader(name));
    if (i < 0) missingCols.push(name);
    else col.set(def.key, i);
  }
  if (missingCols.length) throw new MappingError(missingCols);

  const emailField: SheetFieldKey = target === "providers" ? "email" : "workEmail";
  const siteByName = new Map(input.sites.map((s) => [normaliseName(s.name), s.id]));
  const unknownSites = new Set<string>();
  const byLink = new Map(input.links.map((l) => [l.matchKey, l.entityId]));
  const byEmail = new Map(input.people.filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p]));
  const byName = new Map<string, ExistingPerson[]>();
  for (const p of input.people) {
    const k = normaliseName(p.name);
    byName.set(k, [...(byName.get(k) ?? []), p]);
  }
  const peopleById = new Map(input.people.map((p) => [p.id, p]));
  const seenKeys = new Map<string, number>();
  const seenEntities = new Map<string, number>();

  const rows: DiffRow[] = [];
  let rowsRead = 0;
  let unchanged = 0;

  for (let r = headerRow; r < values.length; r++) {
    const rowNum = r + 1;
    const cells = values[r] ?? [];
    const cell = (k: SheetFieldKey) => (col.has(k) ? String(cells[col.get(k)!] ?? "").trim() : "");
    if ([...col.keys()].every((k) => !cell(k))) continue; // blank row
    rowsRead++;

    const problems: string[] = [];
    const name = (col.has("name") ? cell("name") : [cell("firstName"), cell("lastName")].filter(Boolean).join(" ")).replace(/\s+/g, " ");
    const vals: RowValues = { name };
    if (!name) problems.push("No name.");

    for (const def of defs) {
      if (!col.has(def.key) || ["name", "firstName", "lastName"].includes(def.key)) continue;
      const raw = cell(def.key);
      if (!raw) continue;
      if (def.kind === "email") {
        const v = raw.toLowerCase();
        if (EMAIL_RE.test(v)) (vals as unknown as Record<string, string>)[def.key] = v;
        else problems.push(`${def.label} "${raw}" is not an email address.`);
      } else if (def.kind === "date") {
        const v = parseSheetDate(raw);
        if (v) (vals as unknown as Record<string, string>)[def.key] = v;
        else problems.push(`${def.label} "${raw}" is not a date the app can read.`);
      } else if (def.kind === "sites") {
        const ids: string[] = [];
        for (const part of raw.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean)) {
          const id = siteByName.get(normaliseName(part));
          if (id) ids.includes(id) || ids.push(id);
          else unknownSites.add(part);
        }
        if (ids.length) vals.siteIds = ids.sort();
      } else {
        (vals as unknown as Record<string, string>)[def.key] = raw.replace(/\s+/g, " ");
      }
    }

    const email = vals[emailField as "email" | "workEmail"];
    const matchKey = email ? `email:${email}` : `name:${normaliseName(name)}`;

    // Match to an existing person.
    let person: ExistingPerson | undefined;
    const linked = byLink.get(matchKey);
    if (linked) person = peopleById.get(linked);
    if (!person && email) person = byEmail.get(email);
    if (!person && name) {
      const same = (byName.get(normaliseName(name)) ?? []).filter((p) => !email || !p.email || p.email.toLowerCase() === email);
      if (same.length === 1) person = same[0];
      else if (same.length > 1) problems.push(`More than one person in the app is named "${name}". Add an email column to tell them apart.`);
    }

    const dupRow = seenKeys.get(matchKey);
    if (dupRow) problems.push(`Same person as row ${dupRow}.`);
    else seenKeys.set(matchKey, rowNum);
    if (person) {
      const dupEntity = seenEntities.get(person.id);
      if (dupEntity && dupEntity !== dupRow) problems.push(`Matches the same person as row ${dupEntity}.`);
      else if (!dupEntity) seenEntities.set(person.id, rowNum);
    }

    // Field-by-field changes.
    const changes: SheetFieldChange[] = [];
    const labelOf = (k: SheetFieldKey) => defs.find((d) => d.key === k)?.label ?? k;
    if (name && (!person || person.name !== name)) changes.push({ field: "name", label: "Name", from: person?.name ?? null, to: name });
    for (const def of defs) {
      const k = def.key;
      if (["name", "firstName", "lastName", "sites"].includes(k)) continue;
      const v = (vals as unknown as Record<string, string | undefined>)[k];
      if (v === undefined) continue;
      const current = person?.fields[k] ?? null;
      if ((current ?? "") !== v) changes.push({ field: k, label: labelOf(k), from: current, to: v });
    }
    if (vals.siteIds) {
      const cur = [...(person?.siteIds ?? [])].sort();
      if (cur.join(",") !== vals.siteIds.join(",")) {
        const names = (ids: string[]) => ids.map((id) => input.sites.find((s) => s.id === id)?.name ?? id).join(", ");
        changes.push({ field: "sites", label: labelOf("sites"), from: cur.length ? names(cur) : null, to: names(vals.siteIds) });
      }
    }

    if (!person && target === "scribes" && !vals.workEmail && !problems.some((p) => p.startsWith("Work email"))) {
      problems.push("New scribes need a work email.");
    }

    if (person && changes.length === 0 && problems.length === 0) {
      unchanged++;
      rows.push({ change: null, entityId: person.id, matchKey, values: vals });
      continue;
    }
    const kind = person ? "update" : "create";
    const change: SheetChange = {
      key: hash(JSON.stringify([kind, person?.id ?? null, matchKey, rowNum, changes])),
      kind,
      entityId: person?.id ?? null,
      name: name || `Row ${rowNum}`,
      row: rowNum,
      changes,
      problems,
    };
    rows.push({ change, entityId: person?.id ?? null, matchKey, values: vals });
  }

  const present = new Set(rows.map((r) => r.entityId).filter(Boolean));
  const notInSheet = input.links
    .filter((l) => !present.has(l.entityId) && peopleById.has(l.entityId))
    .map((l) => ({ entityId: l.entityId, name: peopleById.get(l.entityId)!.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const warnings: string[] = [];
  if (unknownSites.size) {
    warnings.push(`These site names aren't Sites in the app and were ignored: ${[...unknownSites].sort().join(", ")}. Add them on the Sites page or fix the spelling in the Sheet.`);
  }

  return {
    preview: {
      target,
      sheetTitle: input.sheetTitle,
      rowsRead,
      unchanged,
      changes: rows.flatMap((r) => (r.change ? [r.change] : [])),
      notInSheet,
      warnings,
    },
    rows,
  };
}
