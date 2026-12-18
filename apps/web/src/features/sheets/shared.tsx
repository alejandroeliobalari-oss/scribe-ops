/**
 * Google Sheet sources: hooks and the small pieces the Providers, Scribes and Sites pages render
 * (the "Sheets" button, the Not in Sheet badge, and where a record's values came from).
 * Owned by the Sheet sync thread.
 */
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, FileSpreadsheet } from "lucide-react";
import type { FieldProvenance, Provenance, SheetFlags, SheetKind, SheetSource } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ApiError, get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";

export const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";

const ENTITY = { sites: "site", providers: "provider", scribes: "scribe" } as const;

export function useSheetSources() {
  return useQuery({ queryKey: liveKey("sheet_source"), queryFn: () => get<SheetSource[]>("/api/sheets/sources") });
}

/** Ids flagged Not in Sheet. Keyed on the directory entity, so applies and edits refresh it. */
export function useSheetFlags(kind: SheetKind) {
  return useQuery({
    queryKey: liveKey(ENTITY[kind], "sheet-flags"),
    queryFn: () => get<SheetFlags>("/api/sheets/flags"),
    select: (f) => new Set(f[kind]),
  });
}

export function SheetButton() {
  return (
    <Button variant="outline" asChild>
      <Link to="/sheets">
        <FileSpreadsheet /> Sheets
      </Link>
    </Button>
  );
}

export function NotInSheetBadge() {
  return (
    <Badge variant="warning" title="This was in a connected Google Sheet before and is missing from it now.">
      Not in Sheet
    </Badge>
  );
}

/** "Roster › Scribes!G3" chip linking to the cell. */
export function CellLink({ source, className, showSpreadsheet = true }: { source: Provenance; className?: string; showSpreadsheet?: boolean }) {
  return (
    <a
      href={source.url}
      target="_blank"
      rel="noreferrer"
      title={`Open ${source.spreadsheetTitle} › ${source.sheetTitle}, cell ${source.cell}`}
      className={cn(
        "text-muted-foreground hover:text-link inline-flex items-center gap-inner rounded-control border px-1 py-px font-mono text-xs leading-4 whitespace-nowrap",
        className,
      )}
      onClick={(e) => e.stopPropagation()}
    >
      {showSpreadsheet && <span className="font-sans">{source.spreadsheetTitle} ›</span>}
      {source.sheetTitle}!{source.cell}
      <ExternalLink className="size-3" />
    </a>
  );
}

/** Where this record's values were last applied from. Renders nothing for records not from a Sheet. */
export function SheetProvenance({ kind, id }: { kind: SheetKind; id: string }) {
  const q = useQuery({
    queryKey: liveKey(ENTITY[kind], "provenance", id),
    queryFn: () => get<FieldProvenance[]>(`/api/sheets/provenance/${kind}/${id}`),
  });
  if (!q.data?.length) return null;
  return (
    <>
      <Separator className="my-4" />
      <div className="grid gap-stack">
        <div>
          <div className="text-sm font-medium">From Google Sheets</div>
          <p className="text-muted-foreground text-xs">The cell each value was last applied from. Edits made here since then aren't shown.</p>
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-stack gap-y-inner text-sm">
          {q.data.map((p) => (
            <div key={p.field} className="contents">
              <dt className="text-muted-foreground">{p.label}</dt>
              <dd className="flex min-w-0 flex-wrap items-center gap-inner">
                <span className="truncate">{p.value}</span>
                <CellLink source={p.source} showSpreadsheet={false} />
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </>
  );
}

export function sheetErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const body = (e.body ?? {}) as { error?: string };
    switch (body.error) {
      case "google_not_connected":
        return "Your Google account isn't connected. Connect it in Settings, then try again.";
      case "google_missing_scope":
        return "Google hasn't allowed the app to read Sheets yet. Reconnect Google in Settings and allow Sheets access.";
      case "sheets_api_disabled":
        return "The Google Sheets API isn't turned on for the app's Google Cloud project. Enable it in the Google Cloud console.";
      case "sheet_link_invalid":
        return "That doesn't look like a Google Sheets link. Copy the link from the browser's address bar.";
      case "sheet_already_connected":
        return "That spreadsheet is already connected.";
      case "sheet_not_found":
        return "Google couldn't find that spreadsheet. Check the link.";
      case "sheet_no_access":
        return "Your connected Google account can't open that spreadsheet. Share it with that account (view access is enough).";
      case "sheet_tab_not_found":
        return "A tab changed while reading. Check again.";
      case "google_error":
        return "Google didn't answer. Try again in a minute.";
    }
    return `That didn't work (error ${e.status}). Try again.`;
  }
  return "That didn't work. Check your connection and try again.";
}
