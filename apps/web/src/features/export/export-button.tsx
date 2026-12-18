/**
 * <ExportButton />: the one-line hook any list page adds to offer CSV and Google Sheets.
 *   <ExportButton dataset="scribes" />                       API-built and scoped
 *   <ExportButton dataset="shifts" params={{ from, to }} />
 *   <ExportButton table={() => ({ title, columns, rows })} />  what the page shows
 */
import { useId, useState } from "react";
import { Download, ExternalLink, FileSpreadsheet } from "lucide-react";
import { EXPORT_DATASET_LABELS, type ExportDataset, type ExportParams, type ExportTable } from "@scribe-ops/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { datasetToSheets, downloadDataset, downloadTable, exportErrorMessage, tableToSheets } from "@/lib/export";

type Source = { dataset: ExportDataset; params?: ExportParams; table?: never } | { table: () => ExportTable; dataset?: never; params?: never };
type Props = { label?: string; size?: "sm" | "default" } & Source;

export function ExportButton(props: Props) {
  const ex = useExportDialog(props);
  return (
    <>
      <Button variant="outline" size={props.size ?? "default"} onClick={ex.open}>
        <Download /> {props.label ?? "Export"}
      </Button>
      {ex.dialog}
    </>
  );
}

/**
 * DAT9: the same export as a dialog you open from anywhere, e.g. a chart card's ⋯ menu.
 *   const ex = useExportDialog({ table: () => ({ title, columns, rows }) });
 *   <MenuItem onSelect={ex.open}>Export…</MenuItem> … {ex.dialog}
 */
export function useExportDialog(props: Source) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const [busy, setBusy] = useState<"csv" | "sheets" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheetUrl, setSheetUrl] = useState<string | null>(null);
  const title = props.dataset ? EXPORT_DATASET_LABELS[props.dataset] : props.table().title;

  const run = async (kind: "csv" | "sheets") => {
    setBusy(kind);
    setError(null);
    setSheetUrl(null);
    // Open the tab now, while the click still counts as the user's, so pop-up blockers allow it.
    const tab = kind === "sheets" ? window.open("about:blank", "_blank") : null;
    try {
      if (kind === "csv") {
        if (props.dataset) await downloadDataset(props.dataset, props.params);
        else downloadTable(props.table());
        setOpen(false);
      } else {
        const res = props.dataset ? await datasetToSheets(props.dataset, props.params) : await tableToSheets(props.table());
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

  const dialog = (
      <Dialog open={open} onOpenChange={setOpen} aria-labelledby={titleId}>
        <DialogHeader>
          <DialogTitle id={titleId}>Export {title.toLowerCase()}</DialogTitle>
          <DialogDescription>Save a CSV for Excel, or open it as a new Google Sheet in your connected Google account.</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
        {sheetUrl && (
          <p className="text-sm" role="status">
            Sheet created.{" "}
            <a href={sheetUrl} target="_blank" rel="noreferrer" className="text-link inline-flex items-center gap-inner underline-offset-4 hover:underline">
              Open it <ExternalLink className="size-3.5" />
            </a>
          </p>
        )}
        <DialogFooter className="flex flex-col-reverse gap-stack sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => run("sheets")} disabled={!!busy} aria-busy={busy === "sheets"}>
            <FileSpreadsheet /> {busy === "sheets" ? "Creating sheet…" : "Open in Google Sheets"}
          </Button>
          <Button onClick={() => run("csv")} disabled={!!busy} aria-busy={busy === "csv"}>
            <Download /> {busy === "csv" ? "Preparing…" : "Download CSV"}
          </Button>
        </DialogFooter>
      </Dialog>
  );
  return { open: () => (setOpen(true), setError(null), setSheetUrl(null)), dialog };
}
