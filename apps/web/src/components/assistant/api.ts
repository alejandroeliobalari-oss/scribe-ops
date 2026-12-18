/** Owned by workstream: AI assistant. Query hooks shared by the Review, Tasks and Settings screens. */
import { useQuery } from "@tanstack/react-query";
import type { AssistantStatus, Departures, LdaRequestDue } from "@scribe-ops/shared";
import { get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const usePendingCount = () =>
  useQuery({
    queryKey: liveKey("suggestion", "count"),
    queryFn: () => get<{ pending: number }>("/api/assistant/suggestions/count"),
    refetchInterval: 5 * 60_000,
  });

/** Status changes on cron runs (no live event), so poll it gently. */
export const useAssistantStatus = () =>
  useQuery({ queryKey: ["assistant-status"], queryFn: () => get<AssistantStatus>("/api/assistant/status"), refetchInterval: 60_000 });

export const useLdaDue = () =>
  useQuery({ queryKey: liveKey("scribe", "lda-due"), queryFn: () => get<LdaRequestDue[]>("/api/assistant/lda-requests/due") });

export const useDepartures = (days = 90) =>
  useQuery({ queryKey: liveKey("scribe", "departures", days), queryFn: () => get<Departures>(`/api/assistant/departures?days=${days}`) });

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = iso.length === 10 ? new Date(`${iso}T12:00:00`) : new Date(iso);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}\u00a0min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `${h}\u00a0h ago`;
  return formatDate(iso);
}
