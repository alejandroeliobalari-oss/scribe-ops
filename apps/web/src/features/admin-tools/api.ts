/** Workstream 8 admin tools: search, view as, cover when away, per-division settings, restore. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AutomationRuleInput, AutomationRuleView, DeletedRecordView, DelegationInput, DelegationView, DivisionSettingsInput, DivisionSettingsView, SearchResults, ViewAsTarget } from "@scribe-ops/shared";
import { VIEW_AS_KEY, api, del, get, patch, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const searchRoster = (q: string) => get<SearchResults>(`/api/admin-tools/search?q=${encodeURIComponent(q)}`);

/** Sent as the signed-in person, so the list still loads while viewing as someone (the user type switcher). */
export const useViewAsTargets = (enabled: boolean) =>
  useQuery({ queryKey: ["view-as-targets"], queryFn: () => api<ViewAsTarget[]>("/api/admin-tools/view-as/targets", { asMe: true }), enabled, staleTime: 5 * 60_000 });

const LAST_BY_TYPE = "roster.viewAs.lastByType";
/** The person last viewed as for each user type, so switching type is one click (this browser only). */
export function lastViewedByType(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(LAST_BY_TYPE) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

/** Logs the start in the Activity Log, then reloads the app as that user (read-only, this tab only). */
export async function startViewAs(userId: string, role?: string) {
  await api(`/api/admin-tools/view-as/${encodeURIComponent(userId)}`, { method: "POST", asMe: true });
  sessionStorage.setItem(VIEW_AS_KEY, userId);
  if (role) {
    try {
      localStorage.setItem(LAST_BY_TYPE, JSON.stringify({ ...lastViewedByType(), [role]: userId }));
    } catch {
      // Private mode: the switcher just picks the first person next time.
    }
  }
  window.location.assign("/");
}

export function stopViewAs() {
  sessionStorage.removeItem(VIEW_AS_KEY);
  window.location.assign("/");
}

export const useDelegations = (enabled = true) =>
  useQuery({ queryKey: liveKey("team", "delegations"), queryFn: () => get<DelegationView[]>("/api/admin-tools/delegations"), enabled });

export const useDelegationManagers = (enabled = true) =>
  useQuery({
    queryKey: liveKey("team", "delegation-managers"),
    queryFn: () => get<{ userId: string; name: string; roleLabel: string }[]>("/api/admin-tools/delegations/managers"),
    enabled,
  });

export function useSaveDelegation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: DelegationInput) => post<{ id: string }>("/api/admin-tools/delegations", v),
    onSettled: () => qc.invalidateQueries({ queryKey: ["team"] }),
  });
}

export function useRemoveDelegation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => del(`/api/admin-tools/delegations/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["team"] }),
  });
}

export const useDivisionSettings = () =>
  useQuery({ queryKey: liveKey("division", "settings"), queryFn: () => get<DivisionSettingsView[]>("/api/admin-tools/division-settings") });

export function useSaveDivisionSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ divisionId, ...v }: DivisionSettingsInput & { divisionId: string }) =>
      api<DivisionSettingsView>(`/api/admin-tools/division-settings/${divisionId}`, { method: "PUT", body: JSON.stringify(v) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["division"] }),
  });
}

export const useDeleted = () => useQuery({ queryKey: liveKey("activity", "deleted"), queryFn: () => get<DeletedRecordView[]>("/api/admin-tools/deleted") });

export function useRestore() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => post<{ entityType: string; entityId: string }>(`/api/admin-tools/deleted/${id}/restore`),
    onSettled: () => qc.invalidateQueries(),
  });
}

// Automation rules (AI8)
export const useRules = () => useQuery({ queryKey: ["settings", "rules"], queryFn: () => get<AutomationRuleView[]>("/api/admin-tools/rules") });
export const useRuleManagers = () =>
  useQuery({ queryKey: ["settings", "rule-managers"], queryFn: () => get<{ userId: string; name: string; roleLabel: string }[]>("/api/admin-tools/rules/managers") });

export function useRuleMutations() {
  const qc = useQueryClient();
  const onSettled = () => qc.invalidateQueries({ queryKey: ["settings"] });
  return {
    add: useMutation({ mutationFn: (r: AutomationRuleInput) => post<{ id: string }>("/api/admin-tools/rules", r), onSettled }),
    toggle: useMutation({ mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => patch(`/api/admin-tools/rules/${id}`, { enabled }), onSettled }),
    remove: useMutation({ mutationFn: (id: string) => del(`/api/admin-tools/rules/${id}`), onSettled }),
  };
}
