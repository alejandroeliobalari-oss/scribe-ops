/** Words and starter kits (docs/adr/0066): /api/words. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { KitPreview, KitResult, StarterKit, Words, WordsInput } from "@scribe-ops/shared";
import { api, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const useWordsSettings = () => useQuery({ queryKey: liveKey("words"), queryFn: () => get<Words>("/api/words") });

export const useKitPreview = (kit: StarterKit | null) =>
  useQuery({ queryKey: liveKey("words", "kit", kit), queryFn: () => get<KitPreview>(`/api/words/kits/${kit}`), enabled: !!kit });

/** After a change, the menu and titles read the words again from /api/me. */
function useRefresh() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ["words"] });
    void qc.invalidateQueries({ queryKey: ["me"] });
  };
}

export function useSaveWords() {
  const refresh = useRefresh();
  return useMutation({ mutationFn: (w: WordsInput) => api<Words>("/api/words", { method: "PUT", body: JSON.stringify(w) }), onSuccess: refresh });
}

export function useApplyKit() {
  const refresh = useRefresh();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (kit: StarterKit) => post<KitResult>(`/api/words/kits/${kit}`),
    onSuccess: () => {
      refresh();
      for (const k of ["shift_rules", "training_path", "team", "credential", "structure"]) void qc.invalidateQueries({ queryKey: [k] });
    },
  });
}
