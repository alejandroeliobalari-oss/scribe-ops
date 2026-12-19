/** Chief daily operations (round-three ideas WS6, docs/adr/0047): queries and mutations for /api/chief-ops and /api/portal/chief-ops. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  BackupRow,
  CallList,
  CallOutcomeInput,
  ChiefOpsSettings,
  OnCallNow,
  OnCallRepeatInput,
  OnCallSetInput,
  OnCallWeek,
  PortalConfirmations,
  PortalOnCall,
  TomorrowRisks,
  UnconfirmedShift,
} from "@scribe-ops/shared";
import { api, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const base = "/api/chief-ops";
const portal = "/api/portal/chief-ops";
const put = <T,>(path: string, body: unknown) => api<T>(path, { method: "PUT", body: JSON.stringify(body) });

function useAct<V, R = unknown>(mutationFn: (v: V) => Promise<R>, keys: string[] = ["coverage"]) {
  const qc = useQueryClient();
  return useMutation({ mutationFn, onSettled: () => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] }))) });
}

// ---- Managers -------------------------------------------------------------
export const useChiefOpsSettings = () => useQuery({ queryKey: liveKey("coverage", "chief-ops-settings"), queryFn: () => get<ChiefOpsSettings>(`${base}/settings`) });
export const useOnCallWeek = (week: string) => useQuery({ queryKey: liveKey("coverage", "on-call", week), queryFn: () => get<OnCallWeek>(`${base}/on-call?week=${week}`) });
export const useOnCallNow = () => useQuery({ queryKey: liveKey("coverage", "on-call-now"), queryFn: () => get<OnCallNow>(`${base}/on-call/now`), refetchInterval: 5 * 60_000 });
export const useBackups = () => useQuery({ queryKey: liveKey("coverage", "backups"), queryFn: () => get<BackupRow[]>(`${base}/backups`) });
export const useTomorrowRisks = (division: string | null, date?: string) =>
  useQuery({
    queryKey: liveKey("shift", "tomorrow-risks", division, date),
    queryFn: () => get<TomorrowRisks>(`${base}/tomorrow?${new URLSearchParams({ ...(division ? { division } : {}), ...(date ? { date } : {}) })}`),
  });
export const useUnconfirmed = () => useQuery({ queryKey: liveKey("coverage", "unconfirmed"), queryFn: () => get<UnconfirmedShift[]>(`${base}/unconfirmed`) });
export const useCallList = (shiftId: string | null) =>
  useQuery({ queryKey: liveKey("coverage", "call-list", shiftId), queryFn: () => get<CallList>(`${base}/shifts/${shiftId}/call-list`), enabled: !!shiftId });

export function useChiefOpsActions() {
  return {
    saveSettings: useAct((s: ChiefOpsSettings) => put<ChiefOpsSettings>(`${base}/settings`, s)),
    setOnCall: useAct((v: OnCallSetInput) => put<{ changed: number }>(`${base}/on-call`, v)),
    repeatOnCall: useAct((v: OnCallRepeatInput) => post<{ copied: number }>(`${base}/on-call/repeat`, v)),
    setBackup: useAct((v: { userId?: string; backupUserId: string | null }) => put(`${base}/backups`, v)),
    setDaysOff: useAct((v: { userId?: string; dates: string[]; off: boolean }) => put(`${base}/days-off`, v)),
    recordCall: useAct((v: CallOutcomeInput & { shiftId: string }) => post(`${base}/shifts/${v.shiftId}/call-list`, { scribeId: v.scribeId, outcome: v.outcome, note: v.note })),
  };
}

// ---- Scribe portal --------------------------------------------------------
export const usePortalConfirmations = () => useQuery({ queryKey: liveKey("coverage", "my-confirmations"), queryFn: () => get<PortalConfirmations>(`${portal}/confirmations`) });
export const usePortalOnCall = (shiftId: string) => useQuery({ queryKey: ["coverage", "on-call-for", shiftId], queryFn: () => get<PortalOnCall>(`${portal}/on-call/${shiftId}`) });
export const useConfirmShifts = () => useAct((shiftIds?: string[]) => post<{ confirmed: number }>(`${portal}/confirmations`, shiftIds ? { shiftIds } : {}), ["coverage", "shift"]);

/** Error text from an API answer's `message`, else a plain fallback. */
export function chiefOpsError(e: unknown): string | null {
  if (!e) return null;
  const m = (e as { body?: { message?: string } }).body?.message;
  return m ?? "That didn't work. Try again.";
}
