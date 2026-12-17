import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { BackupStatus, OpsErrorView, SecuritySettings, SessionView } from "@scribe-ops/shared";
import { api, del, get, post } from "@/lib/api";

export const useSecuritySettings = () => useQuery({ queryKey: ["security", "settings"], queryFn: () => get<SecuritySettings>("/api/security/settings") });
export const useSessions = () => useQuery({ queryKey: ["security", "sessions"], queryFn: () => get<SessionView[]>("/api/security/sessions") });
export const useBackups = () => useQuery({ queryKey: ["security", "backups"], queryFn: () => get<BackupStatus>("/api/security/backups") });
export const useOpsErrors = () => useQuery({ queryKey: ["security", "errors"], queryFn: () => get<OpsErrorView[]>("/api/security/errors") });

function useSecurityMutation<V>(fn: (v: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["security"] }), qc.invalidateQueries({ queryKey: ["me"] })]) });
}

export const useSaveSecuritySettings = () =>
  useSecurityMutation((v: Partial<SecuritySettings>) => api<SecuritySettings>("/api/security/settings", { method: "PUT", body: JSON.stringify(v) }));
export const useSignOutSession = () => useSecurityMutation((id: string) => del(`/api/security/sessions/${id}`));
export const useSignOutOthers = () => useSecurityMutation(() => post<{ signedOut: number }>("/api/security/sessions/sign-out-others"));
export const useBackupNow = () => useSecurityMutation(() => post<{ status: string }>("/api/security/backups"));
