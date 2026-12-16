/**
 * Google Sheet sources for the directories: hooks and the small pieces the Providers and Scribes
 * pages render (the "Google Sheet" button and the Not in Sheet badge). Owned by the Sheet sync thread.
 */
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { FileSpreadsheet } from "lucide-react";
import type { SheetFlags, SheetSource, SheetTarget } from "@scribe-ops/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ApiError, get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly";

export function useSheetSources() {
  return useQuery({ queryKey: liveKey("sheet_source"), queryFn: () => get<SheetSource[]>("/api/sheets/sources") });
}

/** Ids flagged Not in Sheet. Keyed on the directory entity too, so applies and edits refresh it. */
export function useSheetFlags(target: SheetTarget) {
  return useQuery({
    queryKey: liveKey(target === "providers" ? "provider" : "scribe", "sheet-flags"),
    queryFn: () => get<SheetFlags>("/api/sheets/flags"),
    select: (f) => new Set(f[target]),
  });
}

export function SheetButton({ target }: { target: SheetTarget }) {
  const sources = useSheetSources();
  const connected = sources.data?.some((s) => s.target === target);
  return (
    <Button variant="outline" asChild>
      <Link to={`/${target}/sheet`}>
        <FileSpreadsheet /> {connected ? "Sync from Sheet" : "Connect a Sheet"}
      </Link>
    </Button>
  );
}

export function NotInSheetBadge() {
  return (
    <Badge variant="warning" title="This person was in the connected Google Sheet before and is missing from it now.">
      Not in Sheet
    </Badge>
  );
}

export function sheetErrorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const body = (e.body ?? {}) as { error?: string; columns?: string[]; problems?: string[] };
    switch (body.error) {
      case "google_not_connected":
        return "Your Google account isn't connected. Connect it in Settings, then try again.";
      case "google_missing_scope":
        return "Google hasn't allowed the app to read Sheets yet. Reconnect Google in Settings and allow Sheets access.";
      case "sheets_api_disabled":
        return "The Google Sheets API isn't turned on for the app's Google Cloud project. Enable it in the Google Cloud console.";
      case "sheet_link_invalid":
        return "That doesn't look like a Google Sheets link. Copy the link from the browser's address bar.";
      case "sheet_not_found":
        return "Google couldn't find that spreadsheet. Check the link.";
      case "sheet_no_access":
        return "Your connected Google account can't open that spreadsheet. Share it with that account (view access is enough).";
      case "sheet_tab_not_found":
        return "That tab is no longer in the spreadsheet. Pick the tab again.";
      case "sheet_columns_missing":
        return `These mapped columns aren't in the Sheet any more: ${body.columns?.join(", ")}. Edit the mapping.`;
      case "sheet_mapping_invalid":
        return body.problems?.join(" ") ?? "The column mapping isn't complete.";
      case "google_error":
        return "Google didn't answer. Try again in a minute.";
    }
    return `Something went wrong (${e.status}).`;
  }
  return "Something went wrong. Check your connection and try again.";
}
