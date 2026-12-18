/** AI, automation and manager messaging (round two, workstream 7, docs/adr/0031): API hooks. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AskAnswer, Mentionable, ShiftStory, StartPage, TodayView } from "@scribe-ops/shared";
import { api, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

/** Under "shift" so shift changes refresh it; once a minute too, for clock-ins and stale items. */
export const todayKey = liveKey("shift", "today");

/** division: narrow Today to one of the manager's Divisions (TDY8). refetchMs: the wall display refreshes faster. */
export function useToday(division?: string | null, refetchMs = 60_000) {
  return useQuery({
    queryKey: [...todayKey, division ?? "all"],
    queryFn: () => get<TodayView>(`/api/ai/today${division ? `?division=${encodeURIComponent(division)}` : ""}`),
    refetchInterval: refetchMs,
    placeholderData: (prev) => prev,
  });
}

export function useStartPage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (startPage: StartPage) => api<{ startPage: StartPage }>("/api/ai/start-page", { method: "PUT", body: JSON.stringify({ startPage }) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: todayKey });
      void qc.invalidateQueries({ queryKey: ["me"] });
    },
  });
}

export function useDismissUnusual() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => post(`/api/ai/unusual/${id}/dismiss`), onSuccess: () => qc.invalidateQueries({ queryKey: todayKey }) });
}

/** `signal` gives the current request's AbortSignal, so Cancel can stop it (MOT9). */
export function useAsk(signal?: () => AbortSignal | undefined) {
  return useMutation({ mutationFn: (question: string) => post<AskAnswer>("/api/ai/ask", { question }, { signal: signal?.() }) });
}

export function useShiftStory(shiftId: string, enabled: boolean) {
  return useQuery({ queryKey: liveKey("shift", shiftId, "story"), queryFn: () => get<ShiftStory>(`/api/ai/shifts/${shiftId}/explain`), enabled, staleTime: 60_000 });
}

/** Managers anyone can @mention. Loaded once a session. */
export function useMentionable(enabled = true) {
  return useQuery({ queryKey: liveKey("team", "mentionable"), queryFn: () => get<Mentionable[]>("/api/ai/mentionable"), enabled, staleTime: 10 * 60_000 });
}
