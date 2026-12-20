/** Shift rules (docs/adr/0064): queries and mutations for /api/shift-rules. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ShiftRule, ShiftRulesPreview, ShiftRulesVersionView, ShiftRulesView } from "@scribe-ops/shared";
import { api, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const useShiftRules = () => useQuery({ queryKey: liveKey("shift_rules"), queryFn: () => get<ShiftRulesView>("/api/shift-rules") });

export const useRulesPreview = (draftUpdatedAt: string | null | undefined) =>
  useQuery({
    queryKey: liveKey("shift_rules", "preview", draftUpdatedAt),
    queryFn: () => get<ShiftRulesPreview>("/api/shift-rules/preview"),
    enabled: !!draftUpdatedAt,
  });

function useRefresh() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: ["shift_rules"] });
}

export function useSaveRulesDraft() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: (rules: ShiftRule[]) => api<ShiftRulesVersionView>("/api/shift-rules/draft", { method: "PUT", body: JSON.stringify({ rules }) }),
    onSuccess: refresh,
  });
}

export function useDiscardRulesDraft() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: () => api("/api/shift-rules/draft", { method: "DELETE" }), onSuccess: refresh });
}

export function usePublishRules() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<ShiftRulesVersionView>("/api/shift-rules/publish"),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["shift_rules"] });
      void qc.invalidateQueries({ queryKey: ["shift"] });
    },
  });
}
