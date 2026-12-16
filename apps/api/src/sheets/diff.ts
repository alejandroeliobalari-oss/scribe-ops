/**
 * From verified Tab Readings and cell values to a Sheet Preview and an apply plan. Pure: no I/O.
 *
 * - Every value is read from its cell and carries that cell as provenance; nothing comes from the AI.
 * - An empty cell means "leave as is", never "clear".
 * - The same person or Site on several tabs is merged; disagreeing values block the record.
 * - Matching to existing records: link from an earlier apply, then email (providers: email,
 *   scribes: work email), then a unique name. Sites match by link, then name.
 * - Site names in providers' and scribes' site columns that aren't Sites yet become new Sites.
 * - Records linked at an earlier apply but missing now are reported as Not in Sheet.
 */
import {
  SHEET_FIELDS,
  SHEET_KINDS,
  columnIndex,
  columnLetter,
  spreadsheetUrl,
  type Provenance,
  type SheetChange,
  type SheetFieldChange,
  type SheetFieldKey,
  type SheetKind,
  type SheetPreview,
  type TabReading,
} from "@scribe-ops/shared";
import { EMAIL_RE, hash, normaliseName, parseSheetDate } from "./values";

export interface TabInput {
  reading: TabReading;
  spreadsheetId: string;
  values: string[][];
}

interface Valued {
  value: string;
  source: Provenance;
}

export interface SheetRecord {
  kind: SheetKind;
  row: Provenance;
  name: Valued;
  fields: Partial<Record<SheetFieldKey, Valued>>;
  sites: Valued[];
  problems: string[];
}

export interface ExistingRecord {
  id: string;
  name: string;
  /** providers.email or scribes.workEmail; null for Sites. */
  email: string | null;
  fields: Partial<Record<SheetFieldKey, string | null>>;
  siteIds: string[];
}

export interface ExistingLink {
  sourceId: string;
  sheetId: number;
  target: SheetKind;
  entityId: string;
  matchKey: string;
}

/** A reference to a Site in a plan: an existing id, or one created by the same apply. */
export type SiteRef = { id: string } | { newKey: string };

export interface PlanItem {
  target: SheetKind;
  /** Null for a change that isn't applicable (no change, or blocked). */
  change: SheetChange | null;
  entityId: string | null;
  matchKey: string;
  /** Values to write (only fields the Sheet has a value for). */
  values: Partial<Record<SheetFieldKey, string>> & { name: string };
  siteRefs?: SiteRef[];
  /** Site names as the record lists them, for provenance. */
  sitesLabel?: string;
  /** Provenance of every value the Sheet gave for this record, for the provenance store. */
  provenance: Partial<Record<SheetFieldKey, Provenance>>;
  /** Tabs the record was read from, for links. */
  tabs: { sourceId: string; sheetId: number }[];
}

export interface PreviewInput {
  tabs: TabInput[];
  existing: Record<SheetKind, ExistingRecord[]>;
  links: ExistingLink[];
  checkedAt: string;
}

export interface PreviewResult {
  preview: SheetPreview;
  plan: PlanItem[];
}

function prov(t: TabInput, col: number, row: number): Provenance {
  const cell = `${columnLetter(col)}${row}`;
  return {
    sourceId: t.reading.sourceId,
    spreadsheetTitle: t.reading.spreadsheetTitle,
    sheetId: t.reading.sheetId,
    sheetTitle: t.reading.title,
    cell,
    url: spreadsheetUrl(t.spreadsheetId, t.reading.sheetId, cell),
  };
}

/** Reads the records of one tab. Only the reading's columns are touched. */
export function extractRecords(t: TabInput): { records: SheetRecord[]; skippedNoName: number } {
  const r = t.reading;
  if (r.kind === "other" || r.excluded) return { records: [], skippedNoName: 0 };
  const kind = r.kind;
  const defs = new Map(SHEET_FIELDS[kind].map((f) => [f.key, f]));
  const cols = r.columns.map((c) => ({ ...c, idx: columnIndex(c.column) })).filter((c) => c.idx >= 0);
  const colOf = (f: SheetFieldKey) => cols.find((c) => c.field === f);
  const records: SheetRecord[] = [];
  let skippedNoName = 0;

  for (let i = r.headerRow; i < t.values.length; i++) {
    const rowNum = i + 1;
    const cells = t.values[i] ?? [];
    const get = (f: SheetFieldKey): Valued | null => {
      const c = colOf(f);
      if (!c) return null;
      const v = String(cells[c.idx] ?? "").replace(/\s+/g, " ").trim();
      return v ? { value: v, source: prov(t, c.idx, rowNum) } : null;
    };
    if (cols.every((c) => !String(cells[c.idx] ?? "").trim())) continue;

    let name: Valued | null = get("name");
    if (!name) {
      const first = get("firstName");
      const last = get("lastName");
      if (first || last) name = { value: [first?.value, last?.value].filter(Boolean).join(" "), source: (first ?? last)!.source };
    }
    if (!name) {
      skippedNoName++;
      continue;
    }
    const rec: SheetRecord = { kind, row: { ...name.source, cell: `A${rowNum}`, url: spreadsheetUrl(t.spreadsheetId, r.sheetId, `A${rowNum}:${rowNum}`) }, name, fields: {}, sites: [], problems: [] };
    for (const c of cols) {
      const def = defs.get(c.field)!;
      if (["name", "firstName", "lastName"].includes(c.field)) continue;
      const v = get(c.field);
      if (!v) continue;
      if (def.kind === "email") {
        const e = v.value.toLowerCase();
        if (EMAIL_RE.test(e)) rec.fields[c.field] = { ...v, value: e };
        else rec.problems.push(`${def.label} "${v.value}" (${v.source.sheetTitle}!${v.source.cell}) is not an email address.`);
      } else if (def.kind === "date") {
        const d = parseSheetDate(v.value);
        if (d) rec.fields[c.field] = { ...v, value: d };
        else rec.problems.push(`${def.label} "${v.value}" (${v.source.sheetTitle}!${v.source.cell}) is not a date the app can read.`);
      } else if (def.kind === "sites") {
        for (const part of v.value.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean)) rec.sites.push({ value: part, source: v.source });
      } else {
        rec.fields[c.field] = v;
      }
    }
    records.push(rec);
  }
  return { records, skippedNoName };
}

const ref = (p: Provenance) => `${p.sheetTitle}!${p.cell}`;

interface Merged {
  kind: SheetKind;
  key: string;
  name: Valued;
  fields: Partial<Record<SheetFieldKey, Valued>>;
  sites: Valued[];
  rows: Provenance[];
  problems: string[];
}

function matchKeyOf(kind: SheetKind, r: SheetRecord): string {
  if (kind === "sites") return `name:${normaliseName(r.name.value)}`;
  const email = r.fields[kind === "providers" ? "email" : "workEmail"]?.value;
  return email ? `email:${email}` : `name:${normaliseName(r.name.value)}`;
}

function merge(records: SheetRecord[]): Merged[] {
  const out = new Map<string, Merged>();
  for (const r of records) {
    const key = `${r.kind}|${matchKeyOf(r.kind, r)}`;
    const m = out.get(key);
    if (!m) {
      out.set(key, { kind: r.kind, key: matchKeyOf(r.kind, r), name: r.name, fields: { ...r.fields }, sites: [...r.sites], rows: [r.row], problems: [...r.problems] });
      continue;
    }
    m.rows.push(r.row);
    m.problems.push(...r.problems);
    for (const [k, v] of Object.entries(r.fields) as [SheetFieldKey, Valued][]) {
      const cur = m.fields[k];
      if (!cur) m.fields[k] = v;
      else if (cur.value !== v.value) {
        const label = SHEET_FIELDS[r.kind].find((f) => f.key === k)?.label ?? k;
        m.problems.push(`${label} differs: "${cur.value}" in ${ref(cur.source)} and "${v.value}" in ${ref(v.source)}.`);
      }
    }
    for (const s of r.sites) if (!m.sites.some((x) => normaliseName(x.value) === normaliseName(s.value))) m.sites.push(s);
  }
  return [...out.values()];
}

export function buildPreview(input: PreviewInput): PreviewResult {
  const warnings: string[] = [];
  const all: SheetRecord[] = [];
  for (const t of input.tabs) {
    const { records, skippedNoName } = extractRecords(t);
    all.push(...records);
    if (skippedNoName) warnings.push(`${skippedNoName} row${skippedNoName === 1 ? "" : "s"} on "${t.reading.title}" had values but no name and were skipped.`);
  }
  const merged = merge(all);
  const recordsRead = { sites: 0, providers: 0, scribes: 0 } as Record<SheetKind, number>;
  const unchanged = { sites: 0, providers: 0, scribes: 0 } as Record<SheetKind, number>;
  for (const m of merged) recordsRead[m.kind]++;

  // Sites named in providers'/scribes' site columns that no Sites record covers become Site records.
  const siteKeys = new Set(merged.filter((m) => m.kind === "sites").map((m) => m.key));
  for (const m of merged) {
    for (const s of m.sites) {
      const key = `name:${normaliseName(s.value)}`;
      if (siteKeys.has(key)) continue;
      siteKeys.add(key);
      merged.push({ kind: "sites", key, name: s, fields: {}, sites: [], rows: [s.source], problems: [] });
    }
  }

  const plan: PlanItem[] = [];
  const changes: SheetChange[] = [];
  const present: Record<SheetKind, Set<string>> = { sites: new Set(), providers: new Set(), scribes: new Set() };
  const siteRefByKey = new Map<string, SiteRef>();
  const siteNameById = new Map(input.existing.sites.map((s) => [s.id, s.name]));

  for (const kind of SHEET_KINDS) {
    const people = input.existing[kind];
    const byId = new Map(people.map((p) => [p.id, p]));
    const byLink = new Map(input.links.filter((l) => l.target === kind).map((l) => [l.matchKey, l.entityId]));
    const byEmail = new Map(people.filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p]));
    const byName = new Map<string, ExistingRecord[]>();
    for (const p of people) byName.set(normaliseName(p.name), [...(byName.get(normaliseName(p.name)) ?? []), p]);
    const defs = SHEET_FIELDS[kind];
    const matched = new Map<string, string>();

    for (const m of merged.filter((x) => x.kind === kind)) {
      const problems = [...m.problems];
      const email = kind === "sites" ? undefined : m.fields[kind === "providers" ? "email" : "workEmail"]?.value;
      let person: ExistingRecord | undefined;
      const linked = byLink.get(m.key);
      if (linked) person = byId.get(linked);
      if (!person && email) person = byEmail.get(email);
      if (!person) {
        const same = (byName.get(normaliseName(m.name.value)) ?? []).filter((p) => !email || !p.email || p.email.toLowerCase() === email);
        if (same.length === 1) person = same[0];
        else if (same.length > 1) problems.push(`More than one record in the app is named "${m.name.value}". Add an email column to tell them apart.`);
      }
      if (person) {
        const other = matched.get(person.id);
        if (other) problems.push(`Matches the same ${kind === "sites" ? "Site" : "person"} as ${other}.`);
        else matched.set(person.id, ref(m.rows[0]!));
        present[kind].add(person.id);
      }

      const fieldChanges: SheetFieldChange[] = [];
      const values: PlanItem["values"] = { name: m.name.value };
      const provenance: PlanItem["provenance"] = { name: m.name.source };
      if (!person || person.name !== m.name.value) fieldChanges.push({ field: "name", label: "Name", from: person?.name ?? null, to: m.name.value, source: m.name.source });
      for (const def of defs) {
        if (["name", "firstName", "lastName", "sites"].includes(def.key)) continue;
        const v = m.fields[def.key];
        if (!v) continue;
        values[def.key] = v.value;
        provenance[def.key] = v.source;
        const cur = person?.fields[def.key] ?? null;
        if ((cur ?? "") !== v.value) fieldChanges.push({ field: def.key, label: def.label, from: cur, to: v.value, source: v.source });
      }

      let siteRefs: SiteRef[] | undefined;
      let sitesLabel: string | undefined;
      if (kind !== "sites" && m.sites.length) {
        siteRefs = [];
        const names: string[] = [];
        for (const s of m.sites) {
          const r = siteRefByKey.get(`name:${normaliseName(s.value)}`);
          if (!r) continue;
          if (!siteRefs.some((x) => JSON.stringify(x) === JSON.stringify(r))) {
            siteRefs.push(r);
            names.push("id" in r ? (siteNameById.get(r.id) ?? s.value) : `${s.value} (new)`);
          }
        }
        sitesLabel = names.join(", ");
        const curIds = [...(person?.siteIds ?? [])].sort();
        const nextIds = siteRefs.map((r) => ("id" in r ? r.id : `new:${r.newKey}`)).sort();
        if (curIds.join(",") !== nextIds.join(",")) {
          const label = defs.find((d) => d.key === "sites")!.label;
          fieldChanges.push({
            field: "sites",
            label,
            from: curIds.length ? curIds.map((id) => siteNameById.get(id) ?? id).join(", ") : null,
            to: names.join(", "),
            source: m.sites[0]!.source,
          });
        }
        provenance.sites = m.sites[0]!.source;
      }

      if (!person && kind === "scribes" && !email) problems.push("New scribes need a work email.");

      const tabs = m.rows.map((r) => ({ sourceId: r.sourceId, sheetId: r.sheetId }));
      if (kind === "sites") {
        siteRefByKey.set(m.key, person ? { id: person.id } : { newKey: m.key });
        if (person) siteNameById.set(person.id, person.name);
      }

      if (person && fieldChanges.length === 0 && problems.length === 0) {
        unchanged[kind]++;
        plan.push({ target: kind, change: null, entityId: person.id, matchKey: m.key, values, siteRefs, sitesLabel, provenance, tabs });
        continue;
      }
      const change: SheetChange = {
        key: hash(JSON.stringify([kind, person?.id ?? null, m.key, fieldChanges.map((f) => [f.field, f.to, ref(f.source)]), problems])),
        target: kind,
        kind: person ? "update" : "create",
        entityId: person?.id ?? null,
        name: m.name.value,
        sources: m.rows,
        changes: fieldChanges,
        problems,
      };
      changes.push(change);
      plan.push({ target: kind, change, entityId: person?.id ?? null, matchKey: m.key, values, siteRefs, sitesLabel, provenance, tabs });
    }
  }

  // Links whose tab was read this time but whose record is gone.
  const readTabs = new Set(input.tabs.filter((t) => t.reading.kind !== "other" && !t.reading.excluded).map((t) => `${t.reading.sourceId}:${t.reading.sheetId}`));
  const nameOf = (k: SheetKind, id: string) => input.existing[k].find((p) => p.id === id)?.name;
  const seen = new Set<string>();
  const notInSheet: SheetPreview["notInSheet"] = [];
  for (const l of input.links) {
    const k = `${l.target}:${l.entityId}`;
    if (seen.has(k) || present[l.target].has(l.entityId) || !readTabs.has(`${l.sourceId}:${l.sheetId}`)) continue;
    // Still in a tab that wasn't read (excluded or unreadable)? Then don't flag.
    if (input.links.some((o) => o.target === l.target && o.entityId === l.entityId && !readTabs.has(`${o.sourceId}:${o.sheetId}`))) continue;
    const name = nameOf(l.target, l.entityId);
    if (!name) continue;
    seen.add(k);
    notInSheet.push({ target: l.target, entityId: l.entityId, name });
  }
  notInSheet.sort((a, b) => a.target.localeCompare(b.target) || a.name.localeCompare(b.name));

  return {
    preview: {
      checkedAt: input.checkedAt,
      tabs: input.tabs.map((t) => t.reading),
      recordsRead,
      unchanged,
      changes,
      notInSheet,
      warnings,
    },
    plan,
  };
}
