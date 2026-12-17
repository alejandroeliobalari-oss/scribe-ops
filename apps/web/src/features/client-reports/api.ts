/**
 * Data hooks for round-two workstream 6 (docs/adr/0030): clients and the business review pack,
 * coverage commitments, the new site checklist, scribe intros, the report builder, live
 * Google Sheets and team metrics. API: apps/api/src/routes/client-reports.ts.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  BusinessReview,
  ClientView,
  CommitmentStatus,
  LeadTimeRow,
  ReportResult,
  ReportSpec,
  SavedReportView,
  ScribeIntroView,
  SiteChecklistView,
  UtilisationRow,
  WorkloadRow,
} from "@scribe-ops/shared";
import { ApiError, api, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { errorMessage } from "@/features/directory/shared";

export const BASE = "/api/client-reports";
export const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

/** The API's own message when it sent one, otherwise the shared wording. */
export function errText(e: unknown): string {
  if (e instanceof ApiError) {
    const b = e.body as { message?: string; issues?: { message: string }[] } | null;
    if (b?.message) return b.message;
    if (b?.issues?.[0]?.message) return b.issues[0].message;
  }
  return errorMessage(e);
}

type Range = { from: string; to: string };

export const useClients = () => useQuery({ queryKey: liveKey("site", "clients"), queryFn: () => get<ClientView[]>(`${BASE}/clients`) });

export const useReview = (clientId: string | null, quarter: string) =>
  useQuery({ queryKey: liveKey("shift", "review", clientId, quarter), queryFn: () => get<BusinessReview>(`${BASE}/clients/${clientId}/review?quarter=${quarter}`), enabled: !!clientId });

export const useCommitments = () => useQuery({ queryKey: liveKey("shift", "commitments"), queryFn: () => get<CommitmentStatus[]>(`${BASE}/commitments`) });

export const useSiteChecklists = () => useQuery({ queryKey: liveKey("site", "checklists"), queryFn: () => get<SiteChecklistView[]>(`${BASE}/site-checklists`) });

export const useIntros = (providerId: string) =>
  useQuery({ queryKey: liveKey("provider", "intros", providerId), queryFn: () => get<ScribeIntroView[]>(`${BASE}/intros/${providerId}`) });

export const useSavedReports = () => useQuery({ queryKey: ["saved-reports"], queryFn: () => get<SavedReportView[]>(`${BASE}/reports/saved`) });

export const useRunReport = (spec: ReportSpec | null) =>
  useQuery({
    queryKey: liveKey("shift", "report-run", spec),
    queryFn: () => post<ReportResult>(`${BASE}/reports/run`, spec),
    enabled: !!spec,
    placeholderData: (prev) => prev,
  });

export const useUtilisation = (r: Range) => useQuery({ queryKey: liveKey("shift", "utilisation", r), queryFn: () => get<UtilisationRow[]>(`${BASE}/team/utilisation?from=${r.from}&to=${r.to}`) });
export const useWorkload = (r: Range, enabled: boolean) =>
  useQuery({ queryKey: liveKey("shift", "workload", r), queryFn: () => get<WorkloadRow[]>(`${BASE}/team/workload?from=${r.from}&to=${r.to}`), enabled });
export const useLeadTime = (r: Range) => useQuery({ queryKey: liveKey("shift", "lead-time", r), queryFn: () => get<LeadTimeRow[]>(`${BASE}/team/lead-time?from=${r.from}&to=${r.to}`) });

/** A mutation that refreshes the given query keys when it succeeds (live events also refresh most). */
export function useAct<A, T>(fn: (a: A) => Promise<T>, keys: readonly unknown[][]) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => keys.forEach((k) => qc.invalidateQueries({ queryKey: k })) });
}

export const pct = (r: number | null | undefined, digits = 0) => (r === null || r === undefined ? "—" : `${(r * 100).toFixed(digits)}%`);
