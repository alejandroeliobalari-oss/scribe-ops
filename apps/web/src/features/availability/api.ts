import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ScheduleSettings, UnavailabilityInput, UnavailabilityView } from "@scribe-ops/shared";
import { api, del, get, post } from "@/lib/api";
import { liveKey } from "@/lib/live";

/** Admin: everyone's upcoming Unavailability, or the portal's own (base = /api/portal/unavailability). */
export function useUnavailability(base: string) {
  return useQuery({ queryKey: liveKey("unavailability", base), queryFn: () => get<UnavailabilityView[]>(base) });
}

export function useUnavailabilityActions(base: string) {
  const qc = useQueryClient();
  const onSettled = () => qc.invalidateQueries({ queryKey: ["unavailability"] });
  return {
    add: useMutation({ mutationFn: (v: UnavailabilityInput & { scribeId?: string }) => post<{ id: string }>(base, v), onSettled }),
    remove: useMutation({ mutationFn: (id: string) => del(`${base}/${id}`), onSettled }),
  };
}

export const useScheduleSettings = () =>
  useQuery({ queryKey: liveKey("schedule_settings"), queryFn: () => get<ScheduleSettings>("/api/schedule/settings") });

export function useSaveScheduleSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: ScheduleSettings) => api<ScheduleSettings>("/api/schedule/settings", { method: "PUT", body: JSON.stringify(v) }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["schedule_settings"] }),
  });
}

export function formatRange(start: string, end: string): string {
  const f = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  return start === end ? f(start) : `${f(start)} to ${f(end)}`;
}

export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
