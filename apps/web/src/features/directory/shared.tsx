/**
 * Bits shared by the Scribes, Providers, Sites and Metrics pages.
 * Owned by workstream: Directories, documents and metrics.
 */
import { useQuery } from "@tanstack/react-query";
import type { Site } from "@scribe-ops/shared";
import { Label } from "@/components/ui/label";
import { ApiError, get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { cn } from "@/lib/utils";

export function useSites() {
  return useQuery({ queryKey: liveKey("site"), queryFn: () => get<Site[]>("/api/sites") });
}

/** Today in the user's time zone, YYYY-MM-DD. */
export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function daysUntil(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(y!, m! - 1, d!);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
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
      invalid_input: "Some fields are not valid. Check the emails and dates.",
      file_too_large: "That file is over 10 MB.",
      unsupported_type: "Upload a PDF, Word document, text file, PNG or JPEG.",
      no_patient_info_not_confirmed: "Confirm the file contains no patient information.",
      forbidden: "You don't have access to that.",
    };
    return (code && known[code]) || `Something went wrong (${e.status}).`;
  }
  return "Something went wrong. Check your connection and try again.";
}

/** A labelled form field. */
export function Field({ label, htmlFor, children, className }: { label: string; htmlFor?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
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
  if (sites.length === 0) return <p className="text-muted-foreground text-sm">Add a site first.</p>;
  return (
    <div className="grid gap-1.5 sm:grid-cols-2">
      {sites.map((s) => {
        const checked = value.includes(s.id);
        return (
          <label key={s.id} className="hover:bg-accent flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm">
            <input
              type="checkbox"
              className="accent-primary size-4"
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
