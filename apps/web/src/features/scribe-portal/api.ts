/** Scribe portal round two, managers' side (docs/adr/0027): API hooks for /api/scribe-portal. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ExitSurveySummary, HandoffNoteView, PortalDocumentInput, PortalDocumentView, PortalSettings, PulseMonthResult } from "@scribe-ops/shared";
import { ApiError, api, del, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { patientInfoMessage } from "@/lib/patient-info";

const base = "/api/scribe-portal";

export const usePortalSettings = (enabled = true) => useQuery({ queryKey: liveKey("scribe", "portal-settings"), queryFn: () => get<PortalSettings>(`${base}/settings`), enabled });
export const usePortalDocuments = () => useQuery({ queryKey: liveKey("portal", "admin-documents"), queryFn: () => get<PortalDocumentView[]>(`${base}/documents`) });
export const useHandoffNotes = (providerId: string, hiddenOnly: boolean) =>
  useQuery({
    queryKey: liveKey("provider", "admin-tips", providerId, hiddenOnly),
    queryFn: () => get<HandoffNoteView[]>(`${base}/handoff?${new URLSearchParams({ ...(providerId ? { providerId } : {}), ...(hiddenOnly ? { hidden: "1" } : {}) })}`),
  });
export const usePulseResults = () => useQuery({ queryKey: ["portal-pulse-results"], queryFn: () => get<PulseMonthResult[]>(`${base}/pulse?months=6`) });
export const useExitSurveys = (enabled: boolean) => useQuery({ queryKey: liveKey("scribe", "exit-surveys"), queryFn: () => get<ExitSurveySummary>(`${base}/exit-surveys?days=365`), enabled });

export function usePortalAdminActions() {
  const qc = useQueryClient();
  const refetch = (...keys: string[]) => () => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));
  return {
    saveSettings: useMutation({ mutationFn: (s: PortalSettings) => api<PortalSettings>(`${base}/settings`, { method: "PUT", body: JSON.stringify(s) }), onSettled: refetch("scribe") }),
    addDocument: useMutation({ mutationFn: (d: PortalDocumentInput) => post<{ id: string }>(`${base}/documents`, d), onSettled: refetch("portal") }),
    editDocument: useMutation({ mutationFn: (v: { id: string; doc: PortalDocumentInput }) => api(`${base}/documents/${v.id}`, { method: "PUT", body: JSON.stringify(v.doc) }), onSettled: refetch("portal") }),
    removeDocument: useMutation({ mutationFn: (id: string) => del(`${base}/documents/${id}`), onSettled: refetch("portal") }),
    hideTip: useMutation({ mutationFn: (v: { id: string; hide: boolean }) => post(`${base}/handoff/${v.id}/${v.hide ? "hide" : "show"}`), onSettled: refetch("provider") }),
    removePhoto: useMutation({ mutationFn: (scribeId: string) => del(`${base}/photos/${scribeId}`), onSettled: refetch("scribe") }),
  };
}

export function adminError(e: unknown): string {
  const phi = patientInfoMessage(e);
  if (phi) return phi;
  if (e instanceof ApiError && e.status === 400) {
    const issues = (e.body as { issues?: { message?: string }[] } | null)?.issues;
    return issues?.[0]?.message && issues[0].message !== "Invalid input" ? issues[0].message : "Check the fields and try again.";
  }
  if (e instanceof ApiError && e.status === 403) return "You don't have permission to do that.";
  return "Couldn't save. Try again.";
}
