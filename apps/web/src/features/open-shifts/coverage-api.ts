/** Owned by workstream 4: Open shifts and coverage. Queries and mutations for /api/coverage and /api/portal/coverage. */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CallOutView, Candidate, CoverageBoard, CoverageSettings, DraftRow, PairingRow, PairPref, SwapOption, SwapView } from "@scribe-ops/shared";
import { api, ApiError, del, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const base = "/api/coverage";
const portal = "/api/portal/coverage";
const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

/** Every coverage mutation refetches coverage, shifts and time off when it settles. */
function useAct<V, R = unknown>(mutationFn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => Promise.all(["coverage", "shift", "shift_request", "time_off"].map((k) => qc.invalidateQueries({ queryKey: [k] }))),
  });
}

// ---- Managers -------------------------------------------------------------
/** The Coverage board's range: `days` ahead of today, or a custom From–To range (past dates allowed). */
export type CoverageRangeQuery = { days: number } | { from: string; to: string };

/** Unfilled shifts in the range (the next two weeks unless the manager picks another). */
export const useCoverageBoard = (range: CoverageRangeQuery) =>
  useQuery({
    queryKey: liveKey("shift", "coverage-board", range),
    queryFn: () => get<CoverageBoard>(`${base}/board?${new URLSearchParams("days" in range ? { days: String(range.days) } : range)}`),
    placeholderData: keepPreviousData,
  });
export const useCandidates = (shiftId: string | null) =>
  useQuery({ queryKey: liveKey("shift", "candidates", shiftId), queryFn: () => get<Candidate[]>(`${base}/shifts/${shiftId}/candidates`), enabled: !!shiftId });
export const useDrafts = () => useQuery({ queryKey: liveKey("coverage", "drafts"), queryFn: () => get<DraftRow[]>(`${base}/drafts`) });
export const useManagerSwaps = () => useQuery({ queryKey: liveKey("coverage", "swaps"), queryFn: () => get<SwapView[]>(`${base}/swaps`) });
export const useManagerCallOuts = () => useQuery({ queryKey: liveKey("coverage", "call-outs"), queryFn: () => get<CallOutView[]>(`${base}/call-outs`) });
export const usePairings = (providerId: string | null) =>
  useQuery({ queryKey: liveKey("coverage", "pairings", providerId), queryFn: () => get<PairingRow[]>(`${base}/pairings/${providerId}`), enabled: !!providerId });
export const useCoverageSettings = () => useQuery({ queryKey: liveKey("coverage", "settings"), queryFn: () => get<CoverageSettings>(`${base}/settings`) });

export function useCoverageActions() {
  return {
    askStandby: useAct((shiftId: string) => post<{ asked: number }>(`${base}/shifts/${shiftId}/standby`)),
    // MOT9: pass a signal so Cancel can stop the request.
    autoDraft: useAct(({ weekStart, signal }: { weekStart: string; signal?: AbortSignal }) =>
      post<{ proposed: number; unmatched: number }>(`${base}/drafts`, { weekStart }, { signal }),
    ),
    decideDrafts: useAct((v: { ids: string[]; approve: boolean }) => post<{ assigned: number; stale: number }>(`${base}/drafts/decide`, v)),
    approveSwap: useAct((id: string) => post(`${base}/swaps/${id}/approve`)),
    denySwap: useAct((id: string) => post(`${base}/swaps/${id}/deny`)),
    approveCallOut: useAct((id: string) => post(`${base}/call-outs/${id}/approve`)),
    denyCallOut: useAct((id: string) => post(`${base}/call-outs/${id}/deny`)),
    setPairing: useAct((v: { providerId: string; scribeId: string; kind: PairPref | null; note?: string | null }) =>
      put(`${base}/pairings/${v.providerId}`, { scribeId: v.scribeId, kind: v.kind, note: v.note ?? null }),
    ),
    saveSettings: useAct((s: CoverageSettings) => put<CoverageSettings>(`${base}/settings`, s)),
  };
}

// ---- Scribe portal --------------------------------------------------------
export interface PortalCoverageFeatures {
  standby: boolean;
  swaps: boolean;
  callOuts: boolean;
}
export const usePortalCoverageFeatures = () =>
  useQuery({ queryKey: liveKey("coverage", "portal-features"), queryFn: () => get<PortalCoverageFeatures>(`${portal}/features`), staleTime: 60_000 });
export const useMyStandby = () => useQuery({ queryKey: liveKey("coverage", "portal-standby"), queryFn: () => get<{ dates: string[] }>(`${portal}/standby`) });
export const useMySwaps = () => useQuery({ queryKey: liveKey("coverage", "portal-swaps"), queryFn: () => get<SwapView[]>(`${portal}/swaps`) });
export const useMyCallOuts = () => useQuery({ queryKey: liveKey("coverage", "portal-call-outs"), queryFn: () => get<CallOutView[]>(`${portal}/call-outs`) });
export const useSwapOptions = (shiftId: string | null) =>
  useQuery({ queryKey: liveKey("coverage", "swap-options", shiftId), queryFn: () => get<SwapOption[]>(`${portal}/swaps/options/${shiftId}`), enabled: !!shiftId });

export function usePortalCoverageActions() {
  return {
    setStandby: useAct((dates: string[]) => put<{ dates: string[] }>(`${portal}/standby`, { dates })),
    callOut: useAct((v: { shiftId: string; reason?: string }) => post<{ id: string }>(`${portal}/call-out/${v.shiftId}`, { reason: v.reason || undefined })),
    attest: useAct((id: string) => post(`${portal}/call-outs/${id}/attest`, { toldChief: true, toldProvider: true })),
    withdrawCallOut: useAct((id: string) => del(`${portal}/call-outs/${id}`)),
    proposeSwap: useAct((v: { myShiftId: string; theirShiftId: string; note?: string }) => post<{ id: string }>(`${portal}/swaps`, v)),
    acceptSwap: useAct((id: string) => post(`${portal}/swaps/${id}/accept`)),
    declineSwap: useAct((id: string) => post(`${portal}/swaps/${id}/decline`)),
    withdrawSwap: useAct((id: string) => del(`${portal}/swaps/${id}`)),
  };
}

const MESSAGES: Record<string, string> = {
  not_your_shift: "That shift isn't yours any more.",
  too_far_ahead: "Call-outs are for shifts today or tomorrow. For later dates, ask for time off.",
  already_called_out: "You already called out for that day.",
  overlaps_time_off: "You already have time off that day.",
  not_pending: "Already handled.",
  too_soon: "Give your Chief Scribe a little longer to answer first.",
  stale: "This no longer works because one of the shifts changed, so it was closed.",
  already_pending: "One of these shifts already has a swap waiting.",
  not_swappable: "That shift can't be swapped.",
  off: "This is switched off for your team.",
  not_found: "Not found. It may have been removed.",
};

export function coverageError(e: unknown): string | null {
  if (!e) return null;
  if (e instanceof ApiError) {
    const body = e.body as { error?: string; message?: string } | null;
    return body?.message ?? (body?.error && MESSAGES[body.error]) ?? "That didn't work. Check your connection and try again.";
  }
  return "That didn't work. Check your connection and try again.";
}
