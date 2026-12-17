/** Round two workstream 8: admin and reliability (docs/adr/0032). Queries for the System health page. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AccessDecisionInput,
  AccessReviewView,
  DataHealthReport,
  HandoverInput,
  HandoverPreview,
  HandoverResult,
  HandoverView,
  JobRunView,
  SettingsChangeView,
  TeamMemberView,
  UsageView,
} from "@scribe-ops/shared";
import { get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const KEY = "admin_health" as const;

export const useDataHealth = () => useQuery({ queryKey: liveKey(KEY, "data"), queryFn: () => get<DataHealthReport>("/api/admin-health/data") });
export const useJobs = () => useQuery({ queryKey: liveKey(KEY, "jobs"), queryFn: () => get<JobRunView[]>("/api/admin-health/jobs"), refetchInterval: 60_000 });
export const useUsage = () => useQuery({ queryKey: liveKey(KEY, "usage"), queryFn: () => get<UsageView>("/api/admin-health/usage"), refetchInterval: 5 * 60_000 });
export const useSettingsHistory = () =>
  useQuery({ queryKey: liveKey(KEY, "settings-history"), queryFn: () => get<SettingsChangeView[]>("/api/admin-health/settings-history") });
export const useAccessReview = () => useQuery({ queryKey: liveKey("team", "access-review"), queryFn: () => get<AccessReviewView>("/api/admin-health/access-review") });
export const useHandovers = () => useQuery({ queryKey: liveKey(KEY, "handovers"), queryFn: () => get<HandoverView[]>("/api/admin-health/handovers") });
export const useManagers = () => useQuery({ queryKey: liveKey("team", "members"), queryFn: () => get<TeamMemberView[]>("/api/team/members") });

export function useRevert() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => post<{ ok: true }>(`/api/admin-health/settings-history/${encodeURIComponent(id)}/revert`),
    // A revert can touch any settings card.
    onSettled: () => qc.invalidateQueries(),
  });
}

export function useDecideAccess() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: AccessDecisionInput) => post<AccessReviewView>("/api/admin-health/access-review", v),
    onSuccess: (view) => qc.setQueryData(liveKey("team", "access-review"), view),
    onSettled: () => qc.invalidateQueries({ queryKey: ["team"] }),
  });
}

export const previewHandover = (v: HandoverInput) => post<HandoverPreview>("/api/admin-health/handovers/preview", v);

export function useRunHandover() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: HandoverInput) => post<HandoverResult>("/api/admin-health/handovers", v),
    onSettled: () => qc.invalidateQueries(),
  });
}
