/**
 * Bits shared by the Scribes, Providers, Sites and Metrics pages.
 * Owned by workstream: Directories, documents and metrics.
 */
import { useQuery } from "@tanstack/react-query";
import { type Site } from "@scribe-ops/shared";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { ApiError, get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Search as SearchIcon } from "lucide-react";
import { orgToday } from "@/lib/org-zone";
import { InfoTip } from "@/components/ui/info-tip";

export function useSites() {
  return useQuery({ queryKey: liveKey("site"), queryFn: () => get<Site[]>("/api/sites") });
}

/** Today in the organization's time zone, YYYY-MM-DD (one "today" across Roster, TDY3). */
export function todayLocal(): string {
  return orgToday();
}

export function daysUntil(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(y!, m! - 1, d!);
  const [ty, tm, td] = orgToday().split("-").map(Number);
  const today = new Date(ty!, tm! - 1, td!);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

export function formatDate(date: string | null | undefined): string {
  if (!date) return "";
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    const body = e.body as { error?: string } | null;
    const code = body?.error;
    const known: Record<string, string> = {
      duplicate_work_email: "A scribe with that work email already exists.",
      provider_has_shifts: "This provider has shifts, so it can't be deleted.",
      invalid_input: "Some fields aren't valid. Check the emails and dates.",
      file_too_large: "That file is over 10 MB.",
      unsupported_type: "Upload a PDF, Word document, text file, PNG or JPEG.",
      no_patient_info_not_confirmed: "Confirm the file contains no patient information.",
      documents_not_set_up: "Document storage isn't turned on for this site yet.",
      forbidden: "You don't have access to that.",
    };
    return (code && known[code]) || `That didn't work (error ${e.status}). Try again.`;
  }
  return "That didn't work. Check your connection and try again.";
}

/** A labelled form field. `hint` is a tip beside the label; give its control aria-describedby={`${htmlFor}-hint`}. */
export function Field({ label, hint, htmlFor, children, className }: { label: string; hint?: React.ReactNode; htmlFor?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid gap-inner", className)}>
      {hint ? (
        <div className="flex items-center gap-1">
          <Label htmlFor={htmlFor}>{label}</Label>
          <InfoTip id={htmlFor && `${htmlFor}-hint`}>{hint}</InfoTip>
        </div>
      ) : (
        <Label htmlFor={htmlFor}>{label}</Label>
      )}
      {children}
    </div>
  );
}

/** Makes a clickable table row reachable and usable from the keyboard (Enter or Space opens it). */
export function rowProps(selected: boolean, onOpen: () => void, label: string) {
  return {
    tabIndex: 0,
    "aria-selected": selected,
    "aria-label": label,
    onClick: onOpen,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onOpen();
      }
    },
    className: "selectable cursor-pointer focus-visible:bg-muted/60 focus-visible:-outline-offset-2",
  };
}

/** Scroll the editor into view when it opens below the table (phones and tablets). */
export function revealEditor() {
  if (window.matchMedia("(min-width: 1024px)").matches) return;
  requestAnimationFrame(() => document.getElementById("directory-editor")?.scrollIntoView({ behavior: "smooth", block: "start" }));
}

/** Search box for the directory pages. */
export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative w-full sm:max-w-xs">
      <SearchIcon className="text-muted-foreground pointer-events-none absolute top-2.5 left-2.5 size-4" aria-hidden />
      <Input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onChange("")}
        className="pl-8 [&::-webkit-search-cancel-button]:cursor-pointer"
      />
    </div>
  );
}

/** Checkbox list of Sites, used for Site Training and a Provider's sites. */
export function SiteChecklist({
  sites,
  value,
  onChange,
  disabled,
}: {
  sites: Site[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  if (sites.length === 0) return <p className="text-sm">Add a site on the Sites page first.</p>;
  return (
    <div className="grid gap-inner sm:grid-cols-2">
      {sites.map((s) => {
        const checked = value.includes(s.id);
        return (
          <label
            key={s.id}
            className={cn(
              "hover:bg-accent flex min-h-9 cursor-pointer items-center gap-stack rounded-control border px-2.5 py-1.5 text-sm transition-colors has-[:disabled]:cursor-progress has-[:disabled]:opacity-60",
              checked && "selected border-brand/40",
            )}
          >
            <Checkbox
              checked={checked}
              disabled={disabled}
              onChange={() => onChange(checked ? value.filter((id) => id !== s.id) : [...value, s.id])}
            />
            {s.name}
          </label>
        );
      })}
    </div>
  );
}

export function siteNames(sites: Site[] | undefined, ids: string[]): string {
  if (!sites) return "";
  return ids
    .map((id) => sites.find((s) => s.id === id)?.name)
    .filter(Boolean)
    .join(", ");
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
