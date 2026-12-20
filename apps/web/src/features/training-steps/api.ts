/** Training steps (docs/adr/0057): queries and mutations for /api/training-steps. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PublishPreview, TrainingPathView, TrainingStepInput, TrainingVersionView } from "@scribe-ops/shared";
import { api, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

const KEY = liveKey("training_path");

export const useTrainingPaths = () => useQuery({ queryKey: KEY, queryFn: () => get<TrainingPathView[]>("/api/training-steps") });

export const usePublishPreview = (pathId: string | null, draftUpdatedAt: string | null | undefined) =>
  useQuery({
    queryKey: liveKey("training_path", "preview", pathId, draftUpdatedAt),
    queryFn: () => get<PublishPreview>(`/api/training-steps/${pathId}/preview`),
    enabled: !!pathId && !!draftUpdatedAt,
  });

function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["training_path"] });
    void qc.invalidateQueries({ queryKey: ["scribe"] });
  };
}

export function useCreatePath() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (name: string) => post<{ id: string }>("/api/training-steps", { name }), onSuccess: refresh });
}

export function useUpdatePath() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: string; name?: string; isDefault?: true }) => api(`/api/training-steps/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
    onSuccess: refresh,
  });
}

export function useArchivePath() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: string) => api(`/api/training-steps/${id}`, { method: "DELETE" }), onSuccess: refresh });
}

export function useSaveDraft() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: ({ id, steps }: { id: string; steps: TrainingStepInput[] }) => api<TrainingVersionView>(`/api/training-steps/${id}/draft`, { method: "PUT", body: JSON.stringify({ steps }) }),
    onSuccess: refresh,
  });
}

export function useDiscardDraft() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: string) => api(`/api/training-steps/${id}/draft`, { method: "DELETE" }), onSuccess: refresh });
}

export function usePublish() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (id: string) => post<TrainingVersionView>(`/api/training-steps/${id}/publish`), onSuccess: refresh });
}
