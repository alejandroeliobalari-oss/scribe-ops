/** Senior Chief and leadership tools (round-three ideas WS7, docs/adr/0048): queries and mutations for /api/leadership. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CheckInPack, CheckInView, DaySummary, DivisionGoalInput, GoalProgress, PreferenceSummary, RegularScribeBoard } from "@scribe-ops/shared";
import { api, del, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const base = "/api/leadership";
const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

function useAct<V, R = unknown>(mutationFn: (v: V) => Promise<R>, keys: string[] = ["leadership"]) {
  const qc = useQueryClient();
  return useMutation({ mutationFn, onSettled: () => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] }))) });
}

export const useGoals = (division?: string | null) =>
  useQuery({ queryKey: liveKey("leadership", "goals", division ?? null), queryFn: () => get<GoalProgress[]>(`${base}/goals${division ? `?division=${encodeURIComponent(division)}` : ""}`) });
export const usePackChiefs = () => useQuery({ queryKey: liveKey("leadership", "pack-chiefs"), queryFn: () => get<{ userId: string; name: string }[]>(`${base}/packs`) });
export const usePack = (userId: string | null) =>
  useQuery({ queryKey: liveKey("leadership", "pack", userId), queryFn: () => get<CheckInPack>(`${base}/packs/${userId}`), enabled: !!userId, staleTime: 60_000 });
export const useBoard = () => useQuery({ queryKey: liveKey("leadership", "board"), queryFn: () => get<RegularScribeBoard>(`${base}/board`) });
export const useMyDaySummary = (date: string) => useQuery({ queryKey: liveKey("leadership", "day-mine", date), queryFn: () => get<DaySummary>(`${base}/day-summaries/mine?date=${date}`) });
export const useDaySummaries = (date: string, enabled = true) =>
  useQuery({
    queryKey: liveKey("leadership", "day-all", date),
    queryFn: () => get<{ date: string; sent: DaySummary[]; waiting: { userId: string; name: string; drafted: boolean }[] }>(`${base}/day-summaries?date=${date}`),
    enabled,
  });
export const useCheckIns = () => useQuery({ queryKey: liveKey("leadership", "check-ins"), queryFn: () => get<CheckInView[]>(`${base}/check-ins`) });
export const usePreferenceSummary = (providerId: string) =>
  useQuery({ queryKey: liveKey("leadership", "preference", providerId), queryFn: () => get<PreferenceSummary | null>(`${base}/providers/${providerId}/preference-summary`) });

export function useLeadershipActions() {
  return {
    setGoal: useAct((g: DivisionGoalInput) => put<{ id: string }>(`${base}/goals`, g)),
    deleteGoal: useAct((id: string) => del(`${base}/goals/${id}`)),
    addTopic: useAct((v: { chiefUserId: string; text: string }) => post<{ id: string }>(`${base}/topics`, v)),
    topicDone: useAct((id: string) => post(`${base}/topics/${id}/done`)),
    setRegular: useAct((v: { providerId: string; scribeId: string | null }) => put<{ changed: number; updated: number }>(`${base}/board/${v.providerId}/regular`, { scribeId: v.scribeId }), ["leadership", "shift", "weekly_pattern"]),
    setBackup: useAct((v: { providerId: string; scribeId: string | null }) => put(`${base}/board/${v.providerId}/backup`, { scribeId: v.scribeId })),
    saveDay: useAct((v: { date: string; body: string; send: boolean }) => put<DaySummary>(`${base}/day-summaries/mine`, v)),
    checkInDone: useAct((v: { id: string; note?: string }) => post(`${base}/check-ins/${v.id}/done`, { note: v.note }), ["leadership", "task"]),
    summarize: useAct((v: { providerId: string; text?: string; documentId?: string }) => post<PreferenceSummary>(`${base}/providers/${v.providerId}/preference-summary`, { text: v.text, documentId: v.documentId })),
    editSummary: useAct((v: { providerId: string; points: string[]; approve: boolean }) => put<PreferenceSummary>(`${base}/providers/${v.providerId}/preference-summary`, { points: v.points, approve: v.approve })),
    removeSummary: useAct((providerId: string) => del(`${base}/providers/${providerId}/preference-summary`)),
  };
}

/** Error text from an API answer's `message`, else a plain fallback. */
export function leadershipError(e: unknown): string | null {
  if (!e) return null;
  const b = (e as { body?: { message?: string; issues?: { message?: string }[] } }).body;
  return b?.message ?? b?.issues?.[0]?.message ?? "That didn't work. Try again.";
}
