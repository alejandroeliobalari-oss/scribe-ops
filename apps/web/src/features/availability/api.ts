import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ScheduleSettings } from "@scribe-ops/shared";
import { api, get } from "@/lib/api";
import { liveKey } from "@/lib/live";

export const useScheduleSettings = () =>
  useQuery({ queryKey: liveKey("schedule_settings"), queryFn: () => get<ScheduleSettings>("/api/schedule/settings") });

export function useSaveScheduleSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: ScheduleSettings) => api<ScheduleSettings>("/api/schedule/settings", { method: "PUT", body: JSON.stringify(v) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["schedule_settings"] }),
  });
}
