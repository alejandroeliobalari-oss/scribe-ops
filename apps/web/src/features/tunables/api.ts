/** Settings values that used to be fixed in code (docs/adr/0052): GET/PUT /api/tunables. */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_TUNABLES, type Tunables, type TunablesInput } from "@scribe-ops/shared";
import { api, get } from "@/lib/api";
import { liveKey } from "@/lib/live";
import { setTimeStyle } from "@/lib/format";
import { useCan } from "@/lib/auth";

/** Every value, defaults filled in. Managers only; anyone else (and the first paint) gets the defaults. */
export function useTunables(enabled = true): Tunables {
  return useTunablesQuery(enabled).data ?? DEFAULT_TUNABLES;
}

/** The query itself, for the Settings cards: they wait for the saved values before showing a form. */
export function useTunablesQuery(enabled = true) {
  const manager = useCan("schedule");
  return useQuery({
    queryKey: liveKey("schedule_settings", "tunables"),
    queryFn: () => get<Tunables>("/api/tunables"),
    enabled: enabled && manager,
    staleTime: 5 * 60_000,
  });
}

/** Keeps the app-wide time format (Settings > Schedule) in step with the saved value. */
export function useTimeStyleSync(enabled: boolean) {
  const t = useTunables(enabled);
  setTimeStyle(t["time.style"] === "short_chips" ? "short_chips" : "full");
}

export function useSaveTunables() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: TunablesInput) => api<Tunables>("/api/tunables", { method: "PUT", body: JSON.stringify(v) }),
    onSuccess: (data) => qc.setQueryData(liveKey("schedule_settings", "tunables"), data),
    onSettled: () => qc.invalidateQueries({ queryKey: ["schedule_settings"] }),
  });
}

export function tunablesError(e: unknown): string | null {
  if (!e) return null;
  return (e as { body?: { message?: string } }).body?.message ?? "That didn't work. Check your connection and try again.";
}
