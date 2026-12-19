/**
 * Choose the table to import (a CSV file, an Excel workbook or a Google Sheet link) and map its
 * columns, like the Sheets mapping screen. Files are read in the browser; a Google Sheet is
 * read by the API as the connected Google account. Columns that look like patient
 * information, notes or comments can't be picked (docs/adr/0004).
 */
import { useId, useState } from "react";
import { FileUp, Sheet } from "lucide-react";
import {
  credentialImportFields,
  guessCredentialMapping,
  guessImportMapping,
  importFields,
  isBlockedHeader,
  mappingProblems,
  parseCsv,
  type GoogleSheetTable,
  type ImportKind,
  type ImportMapping,
  type ImportSource,
} from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { get } from "@/lib/api";
import { readXlsx, type WorkbookSheet } from "@/lib/xlsx";
import { sheetErrorMessage } from "@/features/sheets/shared";
import { useRequirements } from "@/features/attendance/api";

export interface LoadedTable {
  source: ImportSource;
  /** File name or spreadsheet title. */
  name: string;
  /** Tabs to choose from (Excel sheets or Google Sheet tabs), and the one in use. */
  tabs: string[];
  tab: string | null;
  /** Header row first, every cell as text. */
  rows: string[][];
  /** For Google Sheets: the link, to load another tab. */
  link?: string;
  /** For Excel: every sheet, so switching tabs needs no reload. */
  workbook?: WorkbookSheet[];
}

const MAX_BYTES = 10_000_000;

/** Remembered per kind and header, so next time the same layout maps itself. */
const storageKey = (kind: ImportKind, header: string[]) => `roster.import.mapping.${kind}.${header.join("|").slice(0, 300)}`;

export const header = (t: LoadedTable) => (t.rows[0] ?? []).map((h) => h.trim());
/** First data row, to show what each column holds. */
const sample = (t: LoadedTable) => t.rows[1] ?? [];

/** Credential Types whose dates can come in with a staff list (docs/adr/0057). */
export function useCredentialTypes(kind: ImportKind) {
  const q = useRequirements();
  return kind === "employees" ? (q.data?.types ?? []).map((t) => ({ id: t.id, name: t.name })) : [];
}

export function useTableMapping(kind: ImportKind) {
  const credentialTypes = useCredentialTypes(kind);
  const [table, setTable] = useState<LoadedTable | null>(null);
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const use = (t: LoadedTable) => {
    if (t.rows.length < 2) {
      setError(t.tab ? `"${t.tab}" has no rows under its header. Pick another tab.` : "That file has no rows under its header.");
      setTable({ ...t, rows: [] });
      return;
    }
    setError(null);
    setTable(t);
    const h = header(t);
    const saved = localStorage.getItem(storageKey(kind, h));
    if (saved) return setMapping(JSON.parse(saved) as ImportMapping);
    const guess = guessImportMapping(kind, h);
    const taken = Object.values(guess).filter((v): v is number => typeof v === "number");
    setMapping({ ...guess, ...guessCredentialMapping(h, credentialTypes, taken) });
  };

  const loadFile = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (f.size > MAX_BYTES) return setError("That file is over 10 MB. Export a shorter list.");
    setLoading(true);
    try {
      if (/\.xlsx$/i.test(f.name)) {
        const sheets = await readXlsx(f);
        if (!sheets.length) return setError("That workbook has no sheets.");
        const first = sheets.find((s) => s.rows.length > 1) ?? sheets[0]!;
        use({ source: "excel", name: f.name, tabs: sheets.map((s) => s.name), tab: first.name, rows: first.rows, workbook: sheets });
      } else if (/\.xls$/i.test(f.name)) {
        setError("That's an old Excel file (.xls). Open it in Excel and save as .xlsx or CSV, then try again.");
      } else {
        use({ source: "csv", name: f.name, tabs: [], tab: null, rows: parseCsv(await f.text()) });
      }
    } catch {
      setError("Roster couldn't read that file. Save it as .xlsx or CSV and try again.");
    } finally {
      setLoading(false);
    }
  };

  const loadSheet = async (link: string, tab?: string) => {
    setError(null);
    setLoading(true);
    try {
      const qs = new URLSearchParams({ link, ...(tab ? { tab } : {}) });
      const t = await get<GoogleSheetTable>(`/api/import/google-sheet?${qs}`);
      use({ source: "google_sheet", name: t.title, tabs: t.tabs.map((x) => x.title), tab: t.tab, rows: t.rows, link });
    } catch (e) {
      setError(sheetErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  const pickTab = (tab: string) => {
    if (!table) return;
    if (table.workbook) {
      const s = table.workbook.find((x) => x.name === tab);
      if (s) use({ ...table, tab, rows: s.rows });
    } else if (table.link) void loadSheet(table.link, tab);
  };

  const set = (key: string, col: number | null) => {
    setMapping((m) => {
      const next = { ...m, [key]: col };
      if (table) localStorage.setItem(storageKey(kind, header(table)), JSON.stringify(next));
      return next;
    });
  };

  const reset = () => (setTable(null), setMapping({}), setError(null));
  const ready = !!table && table.rows.length > 1;
  return { table, mapping, error, loading, ready, loadFile, loadSheet, pickTab, set, reset, credentialTypes, problems: ready ? mappingProblems(kind, mapping) : [] };
}

export type TableMapping = ReturnType<typeof useTableMapping>;

/** File drop area plus a Google Sheets link box. */
export function SourcePicker({ label, help, t, onChange }: { label: string; help: string; t: TableMapping; onChange?: () => void }) {
  const id = useId();
  const [link, setLink] = useState("");
  return (
    <div className="space-y-3">
      <NoPatientInfo />
      <label
        htmlFor={id}
        className="border-input hover:bg-muted/40 focus-within:ring-ring/50 flex cursor-pointer flex-col items-center gap-inner rounded-card border border-dashed px-4 py-6 text-center focus-within:ring-[3px]"
      >
        <FileUp className="text-muted-foreground size-5" aria-hidden />
        <span className="text-sm font-medium">{label}</span>
        <span className="text-muted-foreground text-sm">{help}</span>
        <input
          id={id}
          type="file"
          accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          onChange={(e) => (onChange?.(), t.loadFile(e.target.files?.[0]), (e.target.value = ""))}
        />
      </label>
      <form
        className="flex flex-col gap-stack sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (link.trim()) (onChange?.(), t.loadSheet(link.trim()));
        }}
      >
        <div className="grid flex-1 gap-inner">
          <Label htmlFor={`${id}-link`}>Or paste a Google Sheets link</Label>
          <Input id={`${id}-link`} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" />
        </div>
        <Button type="submit" variant="outline" disabled={!link.trim() || t.loading} aria-busy={t.loading}>
          <Sheet /> {t.loading ? "Reading…" : "Read sheet"}
        </Button>
      </form>
      {t.error && <p role="alert" className="text-destructive text-sm">{t.error}</p>}
    </div>
  );
}

/** "Which tab" picker for workbooks and Google Sheets with more than one. */
export function TabPicker({ t, onChange }: { t: TableMapping; onChange?: () => void }) {
  const id = useId();
  if (!t.table || t.table.tabs.length < 2) return null;
  return (
    <div className="grid gap-inner">
      <Label htmlFor={id}>{t.table.source === "excel" ? "Sheet" : "Tab"}</Label>
      <NativeSelect id={id} value={t.table.tab ?? ""} onChange={(e) => (onChange?.(), t.pickTab(e.target.value))} disabled={t.loading}>
        {t.table.tabs.map((x) => <option key={x} value={x}>{x}</option>)}
      </NativeSelect>
    </div>
  );
}

export function MappingEditor({
  kind,
  table,
  mapping,
  onChange,
  credentialTypes = [],
}: {
  kind: ImportKind;
  table: LoadedTable;
  mapping: ImportMapping;
  onChange: (key: string, col: number | null) => void;
  /** Employees: two optional columns per Credential Type (docs/adr/0057). */
  credentialTypes?: { id: string; name: string }[];
}) {
  const creds = credentialImportFields(credentialTypes);
  return (
    <div className="space-y-4">
      <FieldSelects fields={importFields(kind)} table={table} mapping={mapping} onChange={onChange} />
      {creds.length > 0 && (
        <details className="space-y-2" open={creds.some((f) => mapping[f.key] !== undefined && mapping[f.key] !== null)}>
          <summary className="cursor-pointer text-sm font-medium">Credential dates (optional)</summary>
          <p className="text-muted-foreground text-xs">
            Dates from the file count as on file. A later date than Roster's replaces it; an earlier one is left alone. Expiry left empty is worked out
            from each credential's renewal months.
          </p>
          <FieldSelects fields={creds} table={table} mapping={mapping} onChange={onChange} />
        </details>
      )}
    </div>
  );
}

function FieldSelects({
  fields,
  table,
  mapping,
  onChange,
}: {
  fields: readonly { key: string; label: string; help?: string }[];
  table: LoadedTable;
  mapping: ImportMapping;
  onChange: (key: string, col: number | null) => void;
}) {
  const base = useId();
  const h = header(table);
  const first = sample(table);
  return (
    <div className="grid gap-stack sm:grid-cols-2">
      {fields.map((f) => {
        const col = mapping[f.key] ?? null;
        const id = `${base}-${f.key}`;
        return (
          <div key={f.key} className="grid gap-inner">
            <Label htmlFor={id}>{f.label}</Label>
            <NativeSelect id={id} className="w-full" value={col === null ? "" : String(col)} onChange={(e) => onChange(f.key, e.target.value === "" ? null : Number(e.target.value))}>
              <option value="">Not in this table</option>
              {h.map((name, i) => (
                <option key={i} value={i} disabled={isBlockedHeader(name)}>
                  {name || `Column ${i + 1}`}
                  {isBlockedHeader(name) ? " (never read)" : ""}
                </option>
              ))}
            </NativeSelect>
            <p className="text-muted-foreground min-h-4 truncate text-xs">{col !== null && first[col] ? <>e.g. {first[col]}</> : f.help ?? ""}</p>
          </div>
        );
      })}
    </div>
  );
}
