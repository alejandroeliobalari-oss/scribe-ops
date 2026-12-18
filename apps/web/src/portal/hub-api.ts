/** Scribe portal round two (docs/adr/0027): queries and mutations for /api/portal/hub. English only (Ale, 2026-12-17). */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ExitSurveyInput,
  FeedbackInput,
  HandoffNoteView,
  MyExitSurvey,
  MyHandoffProvider,
  MyPulse,
  PayCalendar,
  PortalDocumentView,
  WorkHistory,
} from "@scribe-ops/shared";
import { ApiError, api, del, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { patientInfoMessage } from "@/lib/patient-info";

const base = "/api/portal/hub";

export interface HubMe {
  weeklyEmailOn: boolean;
  weeklyEmailOff: boolean;
  photoUrl: string | null;
}

export const useHubMe = () => useQuery({ queryKey: liveKey("scribe", "portal-hub-me"), queryFn: () => get<HubMe>(`${base}/me`) });
export const useProviderTips = (providerId: string | undefined) =>
  useQuery({
    queryKey: liveKey("provider", "portal-tips", providerId ?? ""),
    queryFn: () => get<HandoffNoteView[]>(`${base}/handoff?providerId=${encodeURIComponent(providerId!)}`),
    enabled: !!providerId,
  });
export const useMyTipProviders = () => useQuery({ queryKey: liveKey("provider", "portal-tips-mine"), queryFn: () => get<MyHandoffProvider[]>(`${base}/handoff/mine`) });
export const useLibrary = () => useQuery({ queryKey: liveKey("portal", "portal-library"), queryFn: () => get<PortalDocumentView[]>(`${base}/library`) });
export const useLibraryDoc = (id: string) => useQuery({ queryKey: liveKey("portal", "portal-library", id), queryFn: () => get<PortalDocumentView>(`${base}/library/${id}`) });
export const useMyPulse = () => useQuery({ queryKey: ["portal-pulse"], queryFn: () => get<MyPulse | null>(`${base}/pulse`), staleTime: 10 * 60_000 });
export const useMyExitSurvey = () => useQuery({ queryKey: liveKey("scribe", "portal-exit-survey"), queryFn: () => get<MyExitSurvey>(`${base}/exit-survey`) });
export const usePayCalendar = () =>
  useQuery({ queryKey: liveKey("time_card", "portal-pay-calendar"), queryFn: () => get<PayCalendar>(`${base}/pay-calendar`), staleTime: 60 * 60_000 });
export const fetchHistory = (from: string, to: string) => get<WorkHistory>(`${base}/history?from=${from}&to=${to}`);

export function useHubActions() {
  const qc = useQueryClient();
  const refetch = (...keys: string[]) => () => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));
  return {
    saveTip: useMutation({ mutationFn: (v: { providerId: string; body: string }) => api(`${base}/handoff/${v.providerId}`, { method: "PUT", body: JSON.stringify({ body: v.body }) }), onSettled: refetch("provider") }),
    removeTip: useMutation({ mutationFn: (providerId: string) => del(`${base}/handoff/${providerId}`), onSettled: refetch("provider") }),
    feedback: useMutation({ mutationFn: (v: FeedbackInput) => post<{ id: string }>(`${base}/feedback`, v) }),
    pulse: useMutation({ mutationFn: (score: number) => post(`${base}/pulse`, { score }), onSettled: refetch("portal-pulse") }),
    exitSurvey: useMutation({ mutationFn: (v: ExitSurveyInput) => post(`${base}/exit-survey`, v), onSettled: refetch("scribe") }),
    weeklyEmail: useMutation({ mutationFn: (off: boolean) => api(`${base}/weekly-email`, { method: "PUT", body: JSON.stringify({ off }) }), onSettled: refetch("scribe") }),
    photo: useMutation({ mutationFn: (dataUrl: string) => api<{ photoUrl: string }>(`${base}/photo`, { method: "PUT", body: JSON.stringify({ dataUrl }) }), onSettled: refetch("scribe") }),
    removePhoto: useMutation({ mutationFn: () => del(`${base}/photo`), onSettled: refetch("scribe") }),
  };
}

/** Plain words for a failed call. */
export function hubError(e: unknown): string {
  const phi = patientInfoMessage(e);
  if (phi) return phi;
  const code = e instanceof ApiError ? (e.body as { error?: string } | null)?.error : undefined;
  if (code === "already_answered") return "You already answered this month's question.";
  if (code === "not_due") return "This survey isn't open any more.";
  if (code === "not_found") return "Not found. It may have been removed.";
  if (e instanceof ApiError && e.status === 400) return "Check what you entered and try again.";
  return "That didn't work. Check your connection and try again.";
}
