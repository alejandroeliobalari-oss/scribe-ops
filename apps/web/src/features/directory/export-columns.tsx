/**
 * DIR10: export a directory with the columns you pick, so nobody edits the CSV afterwards.
 * Exports the rows the page shows (search and filters applied). The picked columns are
 * remembered on this device per page.
 */
import * as React from "react";
import { Download, ExternalLink, FileSpreadsheet } from "lucide-react";
import type { ExportCell } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { downloadTable, exportErrorMessage, tableToSheets } from "@/lib/export";

export interface ExportColumn<T> {
  id: string;
  label: string;
  value: (row: T) => ExportCell;
  /** Ticked the first time; defaults to true. */
  defaultOn?: boolean;
}

export function ExportColumnsButton<T>({ page, title, rows, columns }: { page: string; title: string; rows: T[]; columns: ExportColumn<T>[] }) {
  const key = `roster.export.${page}`;
  const [open, setOpen] = React.useState(false);
  const [picked, setPicked] = React.useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null") as string[] | null;
      if (saved?.length) return new Set(saved);
    } catch {
      /* ignore */
    }
    return new Set(columns.filter((c) => c.defaultOn !== false).map((c) => c.id));
  });
  const [busy, setBusy] = React.useState<"csv" | "sheets" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [sheetUrl, setSheetUrl] = React.useState<string | null>(null);
  const cols = columns.filter((c) => picked.has(c.id));
  const table = () => ({ title, columns: cols.map((c) => c.label), rows: rows.map((r) => cols.map((c) => c.value(r))) });
  const remember = (next: Set<string>) => {
    setPicked(next);
    try {
      localStorage.setItem(key, JSON.stringify([...next]));
    } catch {
      /* private mode */
    }
  };
  const run = async (kind: "csv" | "sheets") => {
    setBusy(kind);
    setError(null);
    setSheetUrl(null);
    const tab = kind === "sheets" ? window.open("about:blank", "_blank") : null;
    try {
      if (kind === "csv") {
        downloadTable(table());
        setOpen(false);
      } else {
        const res = await tableToSheets(table());
        setSheetUrl(res.url);
        if (tab) tab.location.href = res.url;
      }
    } catch (e) {
      tab?.close();
      setError(exportErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <Button variant="outline" onClick={() => (setOpen(true), setError(null), setSheetUrl(null))}>
        <Download /> Export
      </Button>
      <Dialog open={open} onOpenChange={setOpen} dirty={false} aria-labelledby={`${page}-export-title`}>
        <DialogHeader>
          <DialogTitle id={`${page}-export-title`}>Export {title.toLowerCase()}</DialogTitle>
          <DialogDescription>
            {rows.length} {rows.length === 1 ? "row" : "rows"}, as the list shows them now. Choose the columns, then save a CSV or open a Google Sheet.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <fieldset className="grid gap-inner sm:grid-cols-2">
            <legend className="mb-1.5 text-sm font-medium">Columns</legend>
            {columns.map((c) => (
              <label key={c.id} className="flex min-h-9 items-center gap-stack text-sm">
                <Checkbox
                  checked={picked.has(c.id)}
                  onChange={(e) => {
                    const next = new Set(picked);
                    if (e.target.checked) next.add(c.id);
                    else next.delete(c.id);
                    remember(next);
                  }}
                />
                {c.label}
              </label>
            ))}
          </fieldset>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          {sheetUrl && (
            <p className="text-sm" role="status">
              Sheet created.{" "}
              <a href={sheetUrl} target="_blank" rel="noreferrer" className="text-link inline-flex items-center gap-inner underline">
                Open it <ExternalLink className="size-3.5" />
              </a>
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => run("sheets")} disabled={!!busy || !cols.length} aria-busy={busy === "sheets"}>
            <FileSpreadsheet /> {busy === "sheets" ? "Creating sheet…" : "Open in Google Sheets"}
          </Button>
          <Button onClick={() => run("csv")} disabled={!!busy || !cols.length} aria-busy={busy === "csv"}>
            <Download /> {busy === "csv" ? "Preparing…" : "Download CSV"}
          </Button>
        </DialogFooter>
      </Dialog>
    </>
  );
}
