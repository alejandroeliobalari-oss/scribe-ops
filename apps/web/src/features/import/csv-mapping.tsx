/**
 * Pick a Humanity CSV export and map its columns, like the Sheets mapping screen.
 * The header is read in the browser to pre-fill the mapping; rows are only read by the API.
 * Columns that look like patient information or notes can't be picked (docs/adr/0004).
 */
import { useId, useState } from "react";
import { FileUp } from "lucide-react";
import { guessHumanityMapping, humanityFields, isBlockedHeader, mappingProblems, parseCsv, type HumanityKind, type HumanityMapping } from "@scribe-ops/shared";
import { NoPatientInfo } from "@/components/no-patient-info";
import { NativeSelect } from "@/components/ui/native-select";
import { Label } from "@/components/ui/label";

export interface CsvFile {
  name: string;
  text: string;
  header: string[];
  /** First data row, to show what each column holds. */
  sample: string[];
  rowCount: number;
}

const MAX_BYTES = 5_000_000;

/** Remembered per kind and header, so next week's export maps itself. */
const storageKey = (kind: HumanityKind, header: string[]) => `roster.humanity.mapping.${kind}.${header.join("|").slice(0, 300)}`;

export function useCsvMapping(kind: HumanityKind) {
  const [file, setFile] = useState<CsvFile | null>(null);
  const [mapping, setMapping] = useState<HumanityMapping>({});
  const [error, setError] = useState<string | null>(null);

  const load = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (f.size > MAX_BYTES) return setError("That file is over 5 MB. Export a shorter date range.");
    const text = await f.text();
    const rows = parseCsv(text);
    if (rows.length < 2) return setError("That file has no rows. Export it from Humanity as CSV.");
    const header = rows[0]!.map((h) => h.trim());
    setFile({ name: f.name, text, header, sample: rows[1]!, rowCount: rows.length - 1 });
    const saved = localStorage.getItem(storageKey(kind, header));
    setMapping(saved ? (JSON.parse(saved) as HumanityMapping) : guessHumanityMapping(kind, header));
  };

  const set = (key: string, col: number | null) => {
    setMapping((m) => {
      const next = { ...m, [key]: col };
      if (file) localStorage.setItem(storageKey(kind, file.header), JSON.stringify(next));
      return next;
    });
  };

  const reset = () => (setFile(null), setMapping({}), setError(null));
  return { file, mapping, error, load, set, reset, problems: file ? mappingProblems(kind, mapping) : [] };
}

export function CsvPicker({ label, help, onFile, error }: { label: string; help: string; onFile: (f: File | undefined) => void; error: string | null }) {
  const id = useId();
  return (
    <div className="space-y-3">
      <NoPatientInfo />
      <label
        htmlFor={id}
        className="border-input hover:bg-muted/40 focus-within:ring-ring/50 flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed px-4 py-6 text-center focus-within:ring-[3px]"
      >
        <FileUp className="text-muted-foreground size-5" aria-hidden />
        <span className="text-sm font-medium">{label}</span>
        <span className="text-muted-foreground text-sm">{help}</span>
        <input id={id} type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => (onFile(e.target.files?.[0]), (e.target.value = ""))} />
      </label>
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
    </div>
  );
}

export function MappingEditor({ kind, file, mapping, onChange }: { kind: HumanityKind; file: CsvFile; mapping: HumanityMapping; onChange: (key: string, col: number | null) => void }) {
  const base = useId();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {humanityFields(kind).map((f) => {
        const col = mapping[f.key] ?? null;
        const id = `${base}-${f.key}`;
        return (
          <div key={f.key} className="grid gap-1.5">
            <Label htmlFor={id}>{f.label}</Label>
            <NativeSelect id={id} className="w-full" value={col === null ? "" : String(col)} onChange={(e) => onChange(f.key, e.target.value === "" ? null : Number(e.target.value))}>
              <option value="">Not in this file</option>
              {file.header.map((h, i) => (
                <option key={i} value={i} disabled={isBlockedHeader(h)}>
                  {h || `Column ${i + 1}`}
                  {isBlockedHeader(h) ? " (never read)" : ""}
                </option>
              ))}
            </NativeSelect>
            <p className="text-muted-foreground min-h-4 truncate text-xs">
              {col !== null && file.sample[col] ? <>e.g. {file.sample[col]}</> : f.help ?? ""}
            </p>
          </div>
        );
      })}
    </div>
  );
}
